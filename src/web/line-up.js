/* Branchbeam's offline authoring workflow. */
(() => {
    'use strict';
    const { kinds, origins, element, sqlGraph, mapScope, reviewScope, layoutGraph, drawGraph, renderReview } = window.LineUpReview;
    const adapter = window.SQLAtlasLocal;
    const example = window.LineUpExample;
    const $ = id => document.getElementById(id);
    const manualKinds = new Set(['measure', 'report', 'rule', 'dataset']);
    const identifier = value => typeof value === 'string' && value.length > 0 && !value.includes('\0');
    const manualId = () => 'manual:' + crypto.randomUUID();
    const emptyReview = () => ({ nodes: [], links: [], changedId: null, summary: '' });
    let imported = { nodes: [], links: [] }, state = emptyReview();
    let inspection = null, editingNode = null, editingLink = null, preview = null;
    let guideIndex = null, examplePreviewed = false;
    let current = { nodes: [], links: [] }, layout, scene, graphKey, scope;
    const canvas = window.setupLineUpCanvas(() => selectObject(null));
    let busy = false, ready = false;

    function loadReview(review) {
        if (review == null) return emptyReview();
        const valid = Array.isArray(review.nodes) && Array.isArray(review.links) &&
            (review.changedId === null || identifier(review.changedId)) &&
            typeof review.summary === 'string' && review.summary.length <= 1000 &&
            review.nodes.every(node => identifier(node?.id) && node.id.startsWith('manual:') &&
                manualKinds.has(node.kind) && typeof node.label === 'string' &&
                node.label.trim() && node.label.length <= 120 &&
                (node.description === undefined || (typeof node.description === 'string' && node.description.length <= 1000))) &&
            review.links.every(link => identifier(link?.id) && identifier(link.source) &&
                identifier(link.target) && link.source !== link.target &&
                typeof link.evidence === 'string' && link.evidence.trim() && link.evidence.length <= 1000);
        if (!valid || new Set(review.nodes.map(node => node.id)).size !== review.nodes.length ||
            new Set(review.links.map(link => link.id)).size !== review.links.length ||
            new Set(review.links.map(link => JSON.stringify([link.source, link.target]))).size !== review.links.length)
            throw new Error('The file contains invalid Branchbeam review data.');
        return {
            nodes: review.nodes.map(({ id, kind, label, description = '' }) => ({ id, kind, label, description })),
            links: review.links.map(({ id, source, target, evidence }) => ({ id, source, target, evidence })),
            changedId: review.changedId, summary: review.summary,
        };
    }

    function syncProject(payload) {
        $('project-name').textContent = payload.name || 'Untitled project';
        state = loadReview(payload.line_up);
        imported = sqlGraph(payload.model);
    }

    function graph() {
        const nodes = [...imported.nodes, ...state.nodes];
        const byId = new Map(nodes.map(node => [node.id, node]));
        const links = state.links.map(link => {
            for (const id of [link.source, link.target]) {
                if (byId.has(id)) continue;
                const missing = { id, label: id, kind: 'missing' };
                nodes.push(missing);
                byId.set(id, missing);
            }
            const gap = [link.source, link.target].some(id => byId.get(id).kind === 'missing');
            return { ...link, origin: gap ? 'gap' : 'manual', evidence: gap
                ? 'An endpoint of this analyst-added link is missing. ' + link.evidence
                : link.evidence };
        });
        const sqlLinks = guideIndex === null ? imported.links : imported.links.map(link => {
            const source = example.sources[link.source];
            return source && link.target === example.view ? { ...link, evidence: source.evidence } : link;
        });
        return { nodes, links: [...sqlLinks, ...links] };
    }

    function options(select, nodes, selected, first) {
        select.replaceChildren(new Option(first, ''));
        for (const node of nodes) select.add(new Option(node.label, node.id));
        select.value = nodes.some(node => node.id === selected) ? selected : '';
    }

    function controls() {
        const editable = current.nodes.filter(node => node.kind !== 'missing');
        const disabled = busy || !ready;
        const guided = guideIndex !== null;
        document.querySelectorAll('.topbar button, #add-object, dialog form input, dialog form textarea, dialog form select, dialog form button, #object-detail button, #object-detail textarea')
            .forEach(node => { node.disabled = disabled; });
        $('add-link').disabled = disabled || guided || editable.length < 2;
        $('add-object').disabled = disabled || guided;
        $('import-button').disabled = disabled || guided;
        $('start-project').disabled = disabled;
        $('welcome-open').disabled = disabled;
        $('load-example').disabled = disabled;
        $('share-map').hidden = guided || !current.nodes.length;
        $('preview-button').hidden = !scope || guided;
        $('preview-button').disabled = disabled || !state.summary.trim();
        $('preview-button').title = state.summary.trim() ? '' : 'Enter a proposed change to preview this review';
        $('clear-trace').disabled = disabled;
        $('guide-preview').disabled = disabled || !scope || !state.summary.trim();
        $('guide-next').disabled = disabled ||
            (guideIndex === example.changeStep && (state.changedId !== example.rule || !state.summary.trim())) ||
            (guideIndex === example.steps.length - 1 && !examplePreviewed);
    }

    function renderGuide() {
        $('example-guide').hidden = guideIndex === null;
        if (guideIndex === null) return;
        const step = example.steps[guideIndex];
        $('guide-progress').textContent = `Echo Base · Step ${guideIndex + 1} of ${example.steps.length}`;
        $('guide-title').textContent = step.title;
        $('guide-instruction').textContent = step.instruction;
        $('guide-next').textContent = step.next;
        $('guide-preview').hidden = guideIndex !== example.steps.length - 1;
    }

    function guideGraph(full) {
        const visible = new Set(example.steps.slice(0, guideIndex + 1).flatMap(step => step.reveal));
        return {
            nodes: full.nodes.filter(node => visible.has(node.id)),
            links: full.links.filter(link => visible.has(link.source) && visible.has(link.target)),
        };
    }

    function addExampleIcons(cards) {
        const ns = 'http://www.w3.org/2000/svg';
        for (const [id, { icon }] of Object.entries(example.sources)) {
            const card = cards.get(id);
            if (!card) continue;
            const svg = document.createElementNS(ns, 'svg');
            svg.setAttribute('class', 'object-pictogram');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('aria-hidden', 'true');
            const path = document.createElementNS(ns, 'path');
            path.setAttribute('d', icon);
            svg.append(path);
            card.append(svg);
        }
    }

    const linkKey = link => JSON.stringify([link.source, link.target, link.id || 'sql']);

    function action(label, handler, style = '') {
        const button = element('button', style, label);
        button.type = 'button';
        button.addEventListener('click', handler);
        return button;
    }

    function markGraph() {
        if (!scene) return;
        const visible = scope && new Set(scope.nodes.map(node => node.id));
        const activeLinks = scope && new Set(scope.links);
        for (const [id, card] of scene.cards) {
            card.setAttribute('aria-pressed', String(inspection?.type === 'node' && id === inspection.id));
            card.classList.toggle('changed', scope?.changedId === id);
            card.classList.toggle('subdued', Boolean(visible && !visible.has(id)));
        }
        for (const [index, { group }] of scene.edges) {
            const link = current.links[index];
            group.setAttribute('aria-pressed', String(inspection?.type === 'link' && linkKey(link) === inspection.id));
            group.classList.toggle('subdued', Boolean(activeLinks && !activeLinks.has(link)));
        }
    }

    function selectObject(id, moveFocus = false) {
        inspection = id ? { type: 'node', id } : null;
        markGraph();
        renderInspector();
        if (moveFocus && inspection) $('close-inspector').focus({ preventScroll: true });
    }

    function selectLink(index, event) {
        const canvasClick = event.type === 'click' && event.detail && $('author-graph').contains(event.currentTarget);
        inspection = { type: 'link', id: linkKey(current.links[index]) };
        markGraph();
        renderInspector();
        if (!canvasClick) $('close-inspector').focus({ preventScroll: true });
    }

    function startTrace(id) {
        inspection = { type: 'node', id };
        act(() => commit({ ...state, changedId: id }), {
            fit: guideIndex !== null && $('author-graph').clientWidth <= 600,
            after: () => $('change-summary')?.focus(),
        });
    }

    function renderInspector() {
        const panel = $('object-detail'), details = $('inspector-content');
        const node = inspection?.type === 'node' && current.nodes.find(item => item.id === inspection.id);
        const link = inspection?.type === 'link' && current.links.find(item => linkKey(item) === inspection.id);
        panel.hidden = !node && !link;
        details.replaceChildren();
        panel.scrollTop = 0;
        if (panel.hidden) {
            inspection = null;
            return;
        }
        const labels = new Map(current.nodes.map(item => [item.id, item.label]));
        const actions = element('div', 'actions');
        if (link) {
            const heading = element('h2', '', labels.get(link.source) + ' → ' + labels.get(link.target));
            heading.id = 'inspection-title';
            details.append(heading, element('p', 'inspection-kind', origins[link.origin]),
                element('p', 'summary inspection-section', link.evidence));
            if (link.id && guideIndex === null) actions.append(action('Edit evidence', () => openLink(link.id)));
        } else {
            const heading = element('h2', '', node.label);
            heading.id = 'inspection-title';
            details.append(heading, element('p', 'inspection-kind', kinds[node.kind] || 'Object'));
            if (node.description) details.append(element('p', 'summary', node.description));
            if (node.kind === 'missing') {
                const references = current.links.filter(item => item.source === node.id).map(item => labels.get(item.target));
                details.append(element('p', 'gap-notice small', references.length
                    ? 'Missing definition. Referenced by ' + [...new Set(references)].join(', ') + '.'
                    : 'This object definition is missing.'));
                if (!node.id.startsWith('manual:'))
                    actions.append(action('Import definition', () => show($('import-dialog')), 'primary'));
            } else if (node.incomplete) {
                details.append(element('p', 'gap-notice small', 'Some SQL dependencies still need verification.'));
            }

            if (node.id === state.changedId) {
                const field = element('label', 'inspection-section', 'Proposed change');
                const input = element('textarea', '');
                input.id = 'change-summary';
                input.rows = 4;
                input.maxLength = 1000;
                input.value = state.summary;
                input.placeholder = 'Describe what is changing';
                input.addEventListener('input', () => {
                    state.summary = input.value;
                    $('save-status').textContent = 'Review edited';
                    controls();
                });
                field.append(input);
                details.append(field);
            } else if (node.kind !== 'missing' && (guideIndex === null || (guideIndex >= example.changeStep && node.id === example.rule))) {
                actions.append(action('Trace impact', () => startTrace(node.id), 'primary'));
            }
            if (guideIndex === null && manualKinds.has(node.kind))
                actions.append(action('Edit object', () => openObject(node.kind, node)));

            if (actions.childElementCount) details.append(actions);
            const connections = element('div', 'inspection-section connection-groups');
            for (const [end, other, label] of [['target', 'source', 'Upstream'], ['source', 'target', 'Downstream']]) {
                const section = element('details', '');
                for (const [index, item] of current.links.entries()) {
                    if (item[end] !== node.id) continue;
                    const neighbor = item[other];
                    const name = action(labels.get(neighbor), () => selectObject(neighbor, true), 'connection-name');
                    const origin = element('span', 'origin ' + item.origin, origins[item.origin]);
                    const inspect = action('View link', event => selectLink(index, event), 'connection-link');
                    inspect.setAttribute('aria-label', `View link from ${labels.get(item.source)} to ${labels.get(item.target)}`);
                    const row = element('div', 'connection');
                    row.append(name, origin, inspect, element('p', 'summary', item.evidence));
                    section.append(row);
                }
                if (!section.childElementCount) continue;
                section.prepend(element('summary', '', label + ' (' + section.childElementCount + ')'));
                connections.append(section);
            }
            if (connections.childElementCount) details.append(connections);
        }
        if (link && actions.childElementCount) details.append(actions);
        controls();
    }

    function clearTrace() {
        act(() => commit({ ...state, changedId: null }));
    }

    function resetInspection() {
        if (!inspection) return;
        const returnFocus = $('object-detail').contains(document.activeElement);
        const anchor = inspection.type === 'node' ? scene.cards.get(inspection.id)
            : scene.edges.get(current.links.findIndex(item => linkKey(item) === inspection.id))?.group;
        selectObject(null);
        if (returnFocus) (anchor || $('author-graph')).focus({ preventScroll: true });
    }

    function render({ fit = false } = {}) {
        const previous = current;
        const full = graph();
        current = guideIndex === null ? full : guideGraph(full);
        scope = reviewScope(current, state.changedId, state.summary);
        const structure = JSON.stringify([current.nodes.map(node => node.id),
            current.links.map(link => [link.source, link.target])]);
        if (fit || structure !== graphKey) layout = layoutGraph(current, fit ? undefined : layout?.positions);
        graphKey = structure;
        const empty = !current.nodes.length;
        $('empty-graph').hidden = !empty;
        document.body.classList.toggle('landing', empty);
        document.body.classList.toggle('guided', guideIndex !== null);
        renderGuide();
        scene = drawGraph($('author-graph'), current, {
            layout, onSelect: selectObject, onLink: selectLink,
        });
        if (guideIndex !== null) addExampleIcons(scene.cards);
        markGraph();
        canvas.setScene(scene, layout);
        $('trace-status').hidden = !scope;
        if (scope) {
            $('inspect-trace').textContent = 'Tracing ' + current.nodes.find(node => node.id === scope.changedId).label;
            $('inspect-trace').title = $('inspect-trace').textContent;
            $('impact-summary').textContent = scope.reports.length +
                (scope.reports.length === 1 ? ' report to review' : ' reports to review');
        }
        renderInspector();
        if (fit || !previous.nodes.length) {
            const focus = $('author-graph').clientWidth <= 600 ? example.steps[guideIndex]?.focus : undefined;
            canvas.fit(focus);
        }
        controls();
    }

    async function commit(next) {
        syncProject(await adapter.request('/api/line-up', { review: next }));
    }

    function note(message, failed = false, dialog = null) {
        const status = dialog?.querySelector('.error') || $('message');
        status.textContent = message;
        if (dialog) status.hidden = !message;
        else status.classList.toggle('error', failed);
    }

    async function act(operation, { dialog = null, message = '', fit = false, after } = {}) {
        if (!ready || busy) return;
        busy = true;
        let succeeded = false;
        note('');
        if (dialog) note('', false, dialog);
        controls();
        try {
            await operation();
            render({ fit });
            if (message) note(message);
            if (dialog) dialog.close();
            $('save-status').textContent = guideIndex !== null ? 'Example session'
                : adapter.persistent ? 'Saved in browser' : 'Download the project to keep changes';
            succeeded = true;
        } catch (error) {
            note(error.message, true, dialog);
        } finally {
            busy = false;
            controls();
            if (dialog?.open && !dialog.contains(document.activeElement))
                dialog.querySelector('input,select,textarea,button').focus();
        }
        if (succeeded) after?.();
    }

    function show(dialog) {
        if (!ready || busy) return;
        if (dialog.querySelector('.error')) note('', false, dialog);
        dialog.showModal();
    }

    function openObject(kind, node = null) {
        editingNode = node?.id || null;
        $('object-title').textContent = (node ? 'Edit ' : 'Add ') + kinds[kind].toLowerCase();
        $('object-name').value = node?.label || '';
        $('object-kind').value = kind;
        $('object-description').value = node?.description || '';
        $('edit-kind').hidden = $('edit-description').hidden = !node;
        $('back-to-types').hidden = Boolean(node);
        $('save-object').textContent = node ? 'Save changes' : 'Add to map';
        show($('object-dialog'));
    }

    function openLink(id = null) {
        editingLink = id;
        const link = state.links.find(item => item.id === id);
        const nodes = graph().nodes.filter(node => node.kind !== 'missing' ||
            node.id === link?.source || node.id === link?.target);
        options($('link-source'), nodes, link?.source || (inspection?.type === 'node' ? inspection.id : null), 'Choose a source');
        options($('link-target'), nodes, link?.target, 'Choose a dependent object');
        $('link-evidence').value = link?.evidence || '';
        $('link-title').textContent = link ? 'Edit link' : 'Add link';
        $('remove-link').hidden = !link;
        show($('link-dialog'));
    }

    function download(filename, contents, type) {
        const url = URL.createObjectURL(new Blob([contents], { type }));
        const anchor = element('a', '');
        anchor.href = url;
        anchor.download = filename;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function standalone(review) {
        const map = review.mode === 'map';
        const doc = document.implementation.createHTMLDocument(map ? 'Branchbeam dependency map' : 'Branchbeam review');
        doc.documentElement.lang = 'en';
        const policy = doc.createElement('meta');
        policy.httpEquiv = 'Content-Security-Policy';
        policy.content = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
        const charset = doc.createElement('meta');
        charset.setAttribute('charset', 'utf-8');
        const viewport = doc.createElement('meta');
        viewport.name = 'viewport';
        viewport.content = 'width=device-width, initial-scale=1';
        doc.head.prepend(charset, policy, viewport);
        doc.head.append(doc.importNode(document.querySelector('link[rel="icon"]'), true));
        doc.head.append(doc.importNode(document.querySelector('head style'), true));
        const top = element('header', 'topbar');
        top.append(element('span', 'brand', 'Branchbeam'), element('span', 'muted small', map ? 'Read-only map' : 'Read-only review'));
        const page = element('main', 'page');
        const body = element('article', 'panel');
        body.id = 'review-content';
        const footer = element('footer', 'muted small');
        const credits = element('a', '', 'Branchbeam by Anton Prisiazhniuk');
        credits.href = 'https://github.com/aprisyazhnyuk/Branchbeam';
        const license = element('details', '');
        license.append(element('summary', '', 'License'), $('project-license').cloneNode(true));
        footer.append(credits, license);
        page.append(body, footer);
        const data = doc.createElement('script');
        data.id = 'review-data';
        data.type = 'application/json';
        data.textContent = JSON.stringify(review).replace(/</g, '\\u003c');
        doc.body.append(top, page, data, doc.importNode($('review-script'), true));
        return '<!doctype html>\n' + doc.documentElement.outerHTML;
    }

    for (const button of document.querySelectorAll('[data-close]'))
        button.addEventListener('click', () => button.closest('dialog').close());
    for (const dialog of document.querySelectorAll('dialog'))
        dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    $('import-button').addEventListener('click', () => show($('import-dialog')));
    const picker = $('type-dialog'), addMenu = $('add-menu-toggle');
    function showPicker(withProjectActions) {
        $('picker-project-actions').hidden = !withProjectActions;
        show(picker);
    }
    function closeAddMenu() {
        addMenu.setAttribute('aria-expanded', 'false');
    }
    function restoreAddMenuFocus() {
        if (addMenu.getAttribute('aria-expanded') !== 'true') return;
        closeAddMenu();
        addMenu.focus({ preventScroll: true });
    }
    addMenu.addEventListener('click', () => {
        addMenu.setAttribute('aria-expanded', String(addMenu.getAttribute('aria-expanded') === 'false'));
    });
    $('start-project').addEventListener('click', () => showPicker(true));
    $('add-object').addEventListener('click', () => {
        restoreAddMenuFocus();
        showPicker(false);
    });
    for (const button of picker.querySelectorAll('[data-kind]')) button.addEventListener('click', () => {
        picker.close();
        openObject(button.dataset.kind);
    });
    $('back-to-types').addEventListener('click', () => {
        $('object-dialog').close();
        show(picker);
    });
    $('picker-import').addEventListener('click', () => {
        picker.close();
        show($('import-dialog'));
    });
    const projectFile = $('project-file');
    for (const id of ['welcome-open', 'picker-open', 'open-project']) {
        $(id).addEventListener('click', () => {
            if (picker.open) picker.close();
            projectFile.click();
        });
    }
    $('add-link').addEventListener('click', () => {
        restoreAddMenuFocus();
        openLink();
    });
    $('about-button').addEventListener('click', () => show($('about-dialog')));
    $('inspect-trace').addEventListener('click', () => selectObject(state.changedId, true));
    $('clear-trace').addEventListener('click', clearTrace);
    $('close-inspector').addEventListener('click', resetInspection);
    const menus = [...document.querySelectorAll('details.menu')];
    document.addEventListener('click', event => {
        for (const menu of menus) if (!menu.contains(event.target) || event.target.closest('button')) menu.open = false;
        if (!event.target.closest('.canvas-tools')) closeAddMenu();
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
        const open = menus.find(menu => menu.open);
        if (open) {
            open.open = false;
            open.querySelector('summary').focus();
        } else if (addMenu.getAttribute('aria-expanded') === 'true' && addMenu.getClientRects().length) {
            closeAddMenu();
            addMenu.focus();
        } else resetInspection();
    });
    projectFile.addEventListener('change', () => {
        const file = projectFile.files[0];
        projectFile.value = '';
        if (!file) return;
        act(async () => {
            note('Opening project…');
            const project = JSON.parse(await file.text());
            loadReview(project?.line_up);
            syncProject(await adapter.request('/api/open', { project }));
            guideIndex = null;
            inspection = null;
        }, { message: 'Project opened.', fit: true });
    });
    $('save-project').addEventListener('click', () => act(async () => {
        await commit(state);
        const project = await adapter.request('/api/export');
        download('Branchbeam.lineage.json', JSON.stringify(project, null, 2), 'application/json');
    }, { message: 'Editable project downloaded.' }));
    $('new-project').addEventListener('click', () => {
        if ((graph().nodes.length || state.summary) &&
            !window.confirm('Start a new project? Download your current project first if you need it.')) return;
        act(async () => {
            syncProject(await adapter.request('/api/new', { name: 'Untitled project' }));
            guideIndex = null;
            inspection = null;
        }, { fit: true, after: () => showPicker(true) });
    });
    $('rename-project').addEventListener('click', () => {
        $('rename-name').value = $('project-name').textContent;
        show($('rename-dialog'));
        $('rename-name').select();
    });
    $('rename-form').addEventListener('submit', event => {
        event.preventDefault();
        act(async () => {
            const name = $('rename-name').value.trim();
            if (!name) throw new Error('Enter a project name.');
            await commit(state);
            syncProject(await adapter.request('/api/rename', { name }));
        }, { dialog: $('rename-dialog') });
    });

    $('import-form').addEventListener('submit', event => {
        event.preventDefault();
        act(async () => {
            const files = await Promise.all([...$('sql-files').files].map(async file =>
                ({ name: file.name, text: await file.text() })));
            if ($('sql-text').value.trim()) files.push({ name: 'Pasted SQL', text: $('sql-text').value });
            if (!files.length) throw new Error('Choose a file or paste SQL.');
            const payload = await adapter.request('/api/import', { files, database: $('sql-database').value.trim() });
            imported = sqlGraph(payload.model);
            await commit(state);
            $('import-form').reset();
        }, { dialog: $('import-dialog'), message: 'SQL imported.' });
    });
    $('object-form').addEventListener('submit', event => {
        event.preventDefault();
        act(async () => {
            const label = $('object-name').value.trim(), kind = $('object-kind').value;
            if (!label) throw new Error('Enter an object name.');
            const description = $('object-description').value.trim();
            const node = { id: editingNode || manualId(), label, kind, description };
            const nodes = editingNode ? state.nodes.map(item => item.id === node.id ? node : item)
                : [...state.nodes, node];
            await commit({ ...state, nodes });
            inspection = { type: 'node', id: node.id };
        }, { dialog: $('object-dialog'), after: () => scene.cards.get(inspection?.id)?.focus({ preventScroll: true }) });
    });
    $('link-form').addEventListener('submit', event => {
        event.preventDefault();
        act(async () => {
            const source = $('link-source').value, target = $('link-target').value;
            const evidence = $('link-evidence').value.trim();
            if (!evidence || !source || !target || source === target)
                throw new Error('Choose two different objects and describe the dependency.');
            if (imported.links.some(link => link.source === source && link.target === target))
                throw new Error('This dependency already comes from SQL.');
            if (state.links.some(link => link.id !== editingLink && link.source === source && link.target === target))
                throw new Error('A manual link already connects these objects in this direction.');
            const link = { id: editingLink || manualId(), source, target, evidence };
            const links = editingLink ? state.links.map(item => item.id === link.id ? link : item)
                : [...state.links, link];
            await commit({ ...state, links });
            if (editingLink) {
                inspection = { type: 'link', id: linkKey(link) };
            } else inspection = { type: 'node', id: target };
        }, { dialog: $('link-dialog') });
    });
    $('remove-link').addEventListener('click', () => act(async () => {
        await commit({ ...state, links: state.links.filter(link => link.id !== editingLink) });
    }, { dialog: $('link-dialog') }));
    function showPreview() {
        const map = preview.mode === 'map';
        $('map-options').hidden = !map;
        $('include-descriptions').checked = false;
        $('export-review').textContent = map ? 'Download map HTML' : 'Download HTML';
        const dialog = $('preview-dialog');
        dialog.setAttribute('aria-label', map ? 'Share map' : 'Preview review');
        renderReview($('preview-content'), preview);
        dialog.showModal();
        dialog.scrollTop = 0;
    }

    $('share-map').addEventListener('click', () => {
        if (guideIndex !== null || !current.nodes.length) return;
        preview = mapScope(current);
        showPreview();
    });
    $('include-descriptions').addEventListener('change', event => {
        preview = mapScope(current, event.target.checked);
        renderReview($('preview-content'), preview);
    });

    function previewReview() {
        act(async () => {
            await commit(state);
            preview = reviewScope(graph(), state.changedId, state.summary.trim());
            showPreview();
            examplePreviewed = guideIndex !== null;
        });
    }
    $('preview-button').addEventListener('click', previewReview);
    $('guide-preview').addEventListener('click', previewReview);
    $('export-review').addEventListener('click', () => {
        const filename = preview.mode === 'map' ? 'Branchbeam-map.html' : 'Branchbeam-review.html';
        download(filename, standalone(preview), 'text/html;charset=utf-8');
    });
    $('load-example').addEventListener('click', async event => {
        const button = event.currentTarget, label = button.textContent;
        button.textContent = 'Opening Echo Base…';
        try {
            await act(async () => {
                const files = JSON.parse($('example-sql').textContent);
                syncProject(await adapter.request('/api/example', { name: 'Echo Base', files, review: example.review }));
                examplePreviewed = false;
                guideIndex = 0;
                inspection = null;
            }, { fit: true, after: () => $('guide-next').focus({ preventScroll: true }) });
        } finally {
            button.textContent = label;
        }
    });
    $('guide-next').addEventListener('click', () => {
        guideIndex = guideIndex < example.steps.length - 1 ? guideIndex + 1 : null;
        inspection = guideIndex === example.changeStep ? { type: 'node', id: example.rule } : null;
        render({ fit: true });
        if (guideIndex === null) $('author-graph').focus({ preventScroll: true });
        if (guideIndex === example.steps.length - 1) $('guide-preview').focus({ preventScroll: true });
    });

    controls();
    adapter.request('/api/project').then(payload => {
        syncProject(payload);
        ready = true;
        render({ fit: true });
        $('save-status').textContent = adapter.persistent ? 'Saved in browser' : 'Download the project to keep changes';
    }).catch(error => note(error.message, true));
})();
