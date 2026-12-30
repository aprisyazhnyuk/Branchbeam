/* Shared graph and review rendering for the editor and offline HTML viewer. */
(() => {
    'use strict';
    const kinds = {
        table: 'Table', view: 'View', rule: 'Business rule', measure: 'Measure',
        report: 'Report', dataset: 'Dataset', missing: 'Missing source',
    };
    const origins = { sql: 'From SQL', manual: 'Analyst link', gap: 'Unresolved' };

    function element(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.className = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function sqlGraph(model) {
        const nodes = model.objects.map(object => ({
            id: object.id, label: object.name, kind: object.kind,
            incomplete: object.kind !== 'missing' && object.status !== 'ready',
        }));
        const byId = new Map(nodes.map(node => [node.id, node]));
        const links = model.object_edges.map(({ source, target }) => ({
            source, target,
            origin: byId.get(source).kind === 'missing' ? 'gap' : 'sql',
            evidence: byId.get(source).kind === 'missing'
                ? 'The target references this source in its imported T-SQL. The source definition is missing.'
                : 'The target references this source in its imported T-SQL.',
        }));
        return { nodes, links };
    }

    function reachable(start, links, from, to) {
        const next = new Map();
        for (const link of links) {
            if (!next.has(link[from])) next.set(link[from], []);
            next.get(link[from]).push(link[to]);
        }
        const ids = new Set([start]);
        for (const id of ids)
            for (const adjacent of next.get(id) || []) ids.add(adjacent);
        return ids;
    }

    function mapScope(graph, includeDescriptions = false) {
        return {
            mode: 'map',
            nodes: graph.nodes.map(({ id, label, kind, incomplete, description }) => {
                const node = { id, label, kind, incomplete };
                if (includeDescriptions && description) node.description = description;
                return node;
            }),
            links: graph.links.map(({ source, target, origin, evidence }) => ({ source, target, origin, evidence })),
        };
    }

    function reviewScope(graph, changedId, summary) {
        const changed = graph.nodes.find(node => node.id === changedId && node.kind !== 'missing');
        if (!changed) return null;
        const upstream = reachable(changedId, graph.links, 'target', 'source');
        const downstream = reachable(changedId, graph.links, 'source', 'target');
        return {
            changedId, summary,
            nodes: graph.nodes.filter(node => upstream.has(node.id) || downstream.has(node.id))
                .map(({ id, label, kind, incomplete }) => ({ id, label, kind, incomplete })),
            links: graph.links.filter(({ source, target }) =>
                (upstream.has(source) && upstream.has(target)) ||
                (downstream.has(source) && downstream.has(target))),
            reports: graph.nodes.filter(node => node.kind === 'report' &&
                node.id !== changedId && downstream.has(node.id)).map(node => node.id),
        };
    }

    const cardWidth = 180, cardHeight = 66, rowSpacing = 110;

    // allow for the 5-unit half-width of the focus stroke, 8 units of space and a rounding margin
    const clearance = 14;
    const columnSpacing = 240;
    const stemOffset = 3 + 11 + 5; // card gap, arrowhead and solid join

    function curveCrossesCard(x, y, stem, endY, card) {
        // both coordinates of the original cubic are monotone, so each subarc fits its endpoint box
        function crosses(start, left, firstY, end, right, lastY) {
            if (right < card.x - clearance || left > card.x + cardWidth + clearance ||
                Math.max(firstY, lastY) < card.y - clearance ||
                Math.min(firstY, lastY) > card.y + cardHeight + clearance) return false;
            if (right - left < .25) return true;
            const t = (start + end) / 2;
            const midX = x + (stem - x) * t * (1.5 - 1.5 * t + t * t);
            const midY = y + (endY - y) * t * t * (3 - 2 * t);
            return crosses(start, left, firstY, t, midX, midY) ||
                crosses(t, midX, midY, end, right, lastY);
        }
        return crosses(0, x, y, 1, stem, endY);
    }

    function routeDependency(source, target, output, input, columns) {
        const x = source.x + cardWidth, y = source.y + output;
        const stem = target.x - stemOffset, endY = target.y + input;
        const start = `M ${x} ${y}`;
        const forward = stem > x;
        let blocked = false, bottom = 0;
        for (let level = source.level; level <= target.level; level++) {
            const cards = columns[level];
            if (level > source.level && level < target.level)
                bottom = Math.max(bottom, cards.at(-1).y + cardHeight);
            if (!blocked) blocked = cards.some(card => card !== source && card !== target &&
                curveCrossesCard(x, y, stem, endY, card));
        }
        if (forward && !blocked) {
            const mid = (x + stem) / 2;
            return { d: `${start} C ${mid} ${y} ${mid} ${endY} ${stem} ${endY}`, stem, endY };
        }

        if (forward && target.x - source.x === columnSpacing) {
            const mid = (x + stem) / 2;
            return { d: `${start} H ${x + clearance} C ${mid} ${y} ${mid} ${endY} ${stem} ${endY}`, stem, endY };
        }

        // sweep across empty space below a shorter column before turning into the target
        const turn = bottom + clearance + 8;
        if (forward && y > turn && endY < turn - 16)
            return { start, x, y, stem, endY, turn };

        // row gaps run uninterrupted across the grid, even for cycles and self links
        const row = forward ? Math.min(source.y, target.y) : Math.max(source.y, target.y);
        const gap = row + (rowSpacing + cardHeight) / 2;
        return { start, x, y, stem, endY, gap, forward };
    }

    function sweepPath({ start, x, y, entry, turn, stem, endY }) {
        const mid = (x + entry) / 2;
        return `${start} H ${x + clearance} C ${mid} ${y} ${entry} ${(turn + y) / 2} ${entry} ${turn}` +
            ` V ${endY + 8} Q ${entry} ${endY} ${entry + 8} ${endY} H ${stem}`;
    }

    function distribute(items, span, step, place) {
        const spacing = Math.min(step, span / Math.max(1, items.length - 1));
        items.forEach((item, index) => place(item, (index - (items.length - 1) / 2) * spacing));
    }

    function routeBends(routes, bounds) {
        const gutters = new Map(), lanes = new Map();
        function addTurn(x, route, key) {
            if (!gutters.has(x)) gutters.set(x, []);
            gutters.get(x).push({ route, key });
        }
        for (const route of routes) {
            if (route.d) continue;
            addTurn(route.stem + stemOffset - (columnSpacing - cardWidth), route, 'entry');
            if (route.turn !== undefined) continue;
            addTurn(route.x, route, 'exit');
            if (!lanes.has(route.gap)) lanes.set(route.gap, []);
            lanes.get(route.gap).push(route);
        }

        // share the gutter between incoming and outgoing links, including links in different rows
        for (const [x, turns] of gutters) {
            turns.sort((a, b) => a.route.y - b.route.y || a.route.endY - b.route.endY);
            distribute(turns, 16, 14, ({ route, key }, offset) => {
                route[key] = x + 25 + offset;
            });
        }
        for (const route of routes) {
            if (route.turn !== undefined) route.d = sweepPath(route);
        }
        for (const [gap, group] of lanes) {
            group.sort((a, b) => a.y - b.y || a.endY - b.endY);
            distribute(group, 14, 10, (route, offset) => {
                const lane = gap + offset;
                route.d = lanePath(route, lane);
                bounds.left = Math.min(bounds.left, route.entry - 5);
                bounds.right = Math.max(bounds.right, route.exit + 5);
                bounds.bottom = Math.max(bounds.bottom, lane + 5);
            });
        }
    }

    function lanePath({ start, stem, endY, y, exit, entry, forward }, lane) {
        const from = Math.sign(lane - y), to = Math.sign(endY - lane);
        const direction = forward ? 1 : -1;
        return `${start} H ${exit - 8} Q ${exit} ${y} ${exit} ${y + from * 8}` +
            ` V ${lane - from * 8} Q ${exit} ${lane} ${exit + direction * 8} ${lane}` +
            ` H ${entry - direction * 8} Q ${entry} ${lane} ${entry} ${lane + to * 8}` +
            ` V ${endY - to * 6} Q ${entry} ${endY} ${entry + 6} ${endY} H ${stem}`;
    }

    function layoutGraph(graph, previous = new Map()) {
        const byId = new Map(graph.nodes.map((node, index) => [node.id, { ...node, index }]));
        const before = new Map(graph.nodes.map(node => [node.id, []]));
        const after = new Map(graph.nodes.map(node => [node.id, []]));
        for (const { source, target } of graph.links)
            if (source !== target) after.get(source).push(target);

        // Break cycles for placement only. Every original arrow is still rendered.
        const sequence = [], complete = new Set(), active = new Set();
        const forward = new Map(graph.nodes.map(node => [node.id, []]));
        for (const { id } of graph.nodes) {
            if (complete.has(id)) continue;
            const stack = [{ id, next: 0 }];
            active.add(id);
            while (stack.length) {
                const frame = stack.at(-1);
                const targets = after.get(frame.id);
                if (frame.next === targets.length) {
                    sequence.push(frame.id);
                    complete.add(frame.id);
                    active.delete(frame.id);
                    stack.pop();
                    continue;
                }
                const target = targets[frame.next++];
                if (active.has(target)) continue;
                forward.get(frame.id).push(target);
                before.get(target).push(frame.id);
                if (!complete.has(target)) {
                    active.add(target);
                    stack.push({ id: target, next: 0 });
                }
            }
        }

        const levels = new Map(graph.nodes.map(node => [node.id, 0]));
        for (const id of sequence.reverse())
            for (const target of forward.get(id))
                levels.set(target, Math.max(levels.get(target), levels.get(id) + 1));
        const columns = [];
        for (const { id } of graph.nodes) {
            const level = levels.get(id);
            (columns[level] ||= []).push(id);
        }
        function stableOrder(a, b) {
            const oldA = previous.get(a), oldB = previous.get(b);
            if (oldA && oldB && oldA.y !== oldB.y) return oldA.y - oldB.y;
            const first = byId.get(a), second = byId.get(b);
            return Number(first.kind === 'missing') - Number(second.kind === 'missing') ||
                first.index - second.index;
        }
        const rows = new Map();
        function order(column, neighbors) {
            const score = new Map(column.map(id => {
                const adjacent = neighbors?.get(id) || [];
                return [id, adjacent.length
                    ? adjacent.reduce((sum, key) => sum + rows.get(key), 0) / adjacent.length
                    : (rows.get(id) ?? 0)];
            }));
            column.sort((a, b) => score.get(a) - score.get(b) || stableOrder(a, b));
            column.forEach((id, row) => rows.set(id, row));
        }
        for (const column of columns) order(column);
        for (const column of columns) order(column, before);
        for (const column of [...columns].reverse()) order(column, forward);

        const positions = new Map();
        const left = graph.links.some(link => levels.get(link.target) === 0) ? 52 : 28;
        let width = 0, height = 0;
        for (const [level, column] of columns.entries()) {
            for (const id of column) {
                const x = left + level * columnSpacing, y = 28 + rows.get(id) * rowSpacing;
                positions.set(id, { x, y, level });
                width = Math.max(width, x + cardWidth + 32);
                height = Math.max(height, y + cardHeight + 44);
            }
        }

        function ports(endpoint, other) {
            const groups = new Map();
            for (const link of graph.links) {
                if (!groups.has(link[endpoint])) groups.set(link[endpoint], []);
                groups.get(link[endpoint]).push(link);
            }
            const offsets = new Map();
            for (const group of groups.values()) {
                group.sort((a, b) => positions.get(a[other]).y - positions.get(b[other]).y);
                distribute(group, 36, 10, (link, offset) => offsets.set(link, cardHeight / 2 + offset));
            }
            return offsets;
        }
        const outputs = ports('source', 'target'), inputs = ports('target', 'source');
        const cards = columns.map(column => column.map(id => positions.get(id)));
        const routes = graph.links.map(link => routeDependency(positions.get(link.source),
            positions.get(link.target), outputs.get(link), inputs.get(link), cards));
        const bounds = { left, top: 28, right: width - 32, bottom: height - 44 };
        routeBends(routes, bounds);
        width = Math.max(width, bounds.right + 8);
        height = Math.max(height, bounds.bottom + 8);
        return { positions, width, height, cardWidth, cardHeight, routes, bounds };
    }

    function graphCardNames(nodes) {
        const names = new Map();
        const matching = new Map();
        for (const node of nodes) {
            if (!['table', 'view', 'missing'].includes(node.kind)) {
                names.set(node.id, node.label);
                continue;
            }
            const parts = node.label.split('.');
            const key = parts.at(-1).toLowerCase();
            if (!matching.has(key)) matching.set(key, []);
            matching.get(key).push({ id: node.id, parts });
        }
        for (const group of matching.values()) {
            let pending = group;
            for (let length = 1; pending.length; length++) {
                const alternatives = new Map();
                for (const item of pending) {
                    const key = item.parts.slice(-length).join('.').toLowerCase();
                    if (!alternatives.has(key)) alternatives.set(key, []);
                    alternatives.get(key).push(item);
                }
                const next = [];
                for (const items of alternatives.values()) {
                    for (const { id, parts } of items) {
                        if (items.length === 1 || parts.length <= length) names.set(id, parts.slice(-length).join('.'));
                        else next.push({ id, parts });
                    }
                }
                pending = next;
            }
        }
        return names;
    }

    function graphPath(classes, d) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('class', classes);
        path.setAttribute('d', d);
        return path;
    }

    function drawGraph(host, graph, { changedId, onSelect, onLink, layout = layoutGraph(graph) } = {}) {
        host.replaceChildren();
        const { positions, width, height } = layout;
        const canvas = element('div', onSelect ? 'graph graph-world' : 'graph');
        const cards = new Map(), edges = new Map();
        canvas.style.width = width + 'px';
        canvas.style.height = height + 'px';
        if (!graph.nodes.length) return { canvas, cards, edges };

        const nodeById = new Map(graph.nodes.map(node => [node.id, node]));
        const namespace = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(namespace, 'svg');
        svg.setAttribute('width', width);
        svg.setAttribute('height', height);
        const padding = document.createElementNS(namespace, 'g');
        if (onLink) svg.append(padding);
        else svg.setAttribute('aria-hidden', 'true');
        for (const [index, link] of graph.links.entries()) {
            const group = document.createElementNS(namespace, 'g');
            const { d, stem, endY } = layout.routes[index];
            const base = stem + 5, tip = base + 11;
            const shaft = d + ' H ' + base;
            const head = ['M', base, endY - 4, 'L', tip, endY, 'L', base, endY + 4, 'Z'].join(' ');
            group.classList.add('dependency', link.origin);
            if (onLink) group.append(graphPath('edge-casing', shaft), graphPath('edge-separator', shaft));
            group.append(graphPath('edge', d), graphPath('edge-stem', `M ${stem - .4} ${endY} H ${base + .25}`),
                graphPath('arrow', head));
            if (onLink) {
                // put wide pointer targets behind every centerline so adjacent links cannot steal clicks
                const hitPath = d + ' H ' + tip;
                const outer = graphPath('edge-hit edge-padding', hitPath);
                outer.addEventListener('pointerenter', () => group.classList.add('near'));
                outer.addEventListener('pointerleave', () => group.classList.remove('near'));
                outer.addEventListener('click', event => onLink(index, event));
                padding.append(outer);
                const title = nodeById.get(link.source).label + ' → ' + nodeById.get(link.target).label;
                group.dataset.linkIndex = index;
                group.setAttribute('role', 'button');
                group.setAttribute('tabindex', '0');
                group.setAttribute('aria-label', title + ' · ' + origins[link.origin]);
                group.append(graphPath('edge-hit', hitPath));
                group.addEventListener('click', event => onLink(index, event));
                group.addEventListener('keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onLink(index, event);
                });
                edges.set(index, { group });
            }
            svg.append(group);
        }
        canvas.append(svg);

        const cardNames = graphCardNames(graph.nodes);
        for (const node of graph.nodes) {
            const { x, y } = positions.get(node.id);
            const card = element(onSelect ? 'button' : 'div', 'card kind-' + node.kind);
            card.style.left = x + 'px';
            card.style.top = y + 'px';
            card.title = node.label;
            if (node.id === changedId) card.classList.add('changed');
            const caption = element('span', 'card-kind');
            caption.append(element('span', '', kinds[node.kind] || 'Object'), element('span', 'change-label', 'Changed'));
            const name = element('span', 'card-name', cardNames.get(node.id));
            name.setAttribute('translate', 'no');
            card.append(name, caption);
            if (onSelect) {
                card.type = 'button';
                card.dataset.objectId = node.id;
                card.setAttribute('aria-label', (kinds[node.kind] || 'Object') + ' · ' + node.label);
                card.addEventListener('click', event => onSelect(node.id, event.detail === 0));
                cards.set(node.id, card);
            }
            canvas.append(card);
        }
        if (onSelect) host.append(canvas);
        else {
            const scroll = element('div', 'graph-scroll');
            scroll.tabIndex = 0;
            scroll.setAttribute('aria-label', 'Lineage diagram');
            scroll.append(canvas);
            host.append(scroll);
        }
        return { canvas, cards, edges };
    }

    function renderReview(host, review) {
        const byId = new Map(review.nodes.map(node => [node.id, node]));
        if (review.mode === 'map') {
            const objects = review.nodes.length, links = review.links.length;
            host.replaceChildren(element('h1', '', 'Full dependency map'),
                element('p', 'muted', objects + (objects === 1 ? ' object' : ' objects') + ' · ' +
                    links + (links === 1 ? ' dependency' : ' dependencies')));
            appendChecks(host, review.nodes);
            appendLineage(host, review, byId);
            const described = review.nodes.filter(node => node.description);
            if (described.length) {
                const section = element('section', 'review-section descriptions');
                section.append(element('h2', '', 'Object descriptions'));
                for (const node of described)
                    section.append(element('h3', 'summary', node.label), element('p', 'summary', node.description));
                host.append(section);
            }
            return;
        }
        const changed = byId.get(review.changedId);
        const proposal = element('section', 'review-section proposal');
        proposal.append(element('h2', '', 'Proposed change'), element('p', 'summary', review.summary));
        host.replaceChildren(element('h1', '', changed.label), proposal);
        const impact = element('section', 'review-section');
        impact.append(element('h2', '', 'Reports to review'));
        if (review.reports.length) {
            const list = element('ul', 'report-list');
            for (const id of review.reports) list.append(element('li', '', byId.get(id).label));
            impact.append(list);
        } else {
            impact.append(element('p', 'muted', 'No downstream reports are linked in this review.'));
        }
        appendChecks(impact, review.nodes);
        host.append(impact, element('p', 'muted small',
            'This review covers dependencies from the imported SQL and links recorded by the analyst.'));
        appendLineage(host, review, byId);
    }

    function appendChecks(host, nodes) {
        const gaps = nodes.filter(node => node.kind === 'missing' || node.incomplete);
        if (gaps.length) {
            const checks = element('section', 'gap-notice');
            const list = element('ul', 'gap-list');
            for (const node of gaps) list.append(element('li', '', node.label));
            checks.append(element('h2', '', 'Dependencies to verify'), list);
            host.append(checks);
        }
    }

    function appendLineage(host, review, byId) {
        const lineage = element('section', 'review-section');
        const legend = element('div', 'map-legend');
        legend.setAttribute('aria-label', 'Dependency types');
        for (const [origin, label] of Object.entries(origins)) {
            const item = element('span');
            const sample = element('i', origin);
            sample.setAttribute('aria-hidden', 'true');
            item.append(sample, label);
            legend.append(item);
        }
        const diagram = element('div', 'review-diagram');
        diagram.id = host.id + '-diagram';
        lineage.append(element('h2', '', 'Lineage'), legend, diagram);
        host.append(lineage);
        drawGraph(diagram, review, { changedId: review.changedId });
        const evidence = element('section', 'review-section');
        evidence.append(element('h2', '', 'Dependency evidence'));
        for (const link of review.links) {
            const item = element('details', 'evidence');
            const title = element('summary', '');
            title.append(element('span', 'origin ' + link.origin, origins[link.origin]),
                element('span', '', byId.get(link.source).label + ' → ' + byId.get(link.target).label));
            item.append(title, element('p', 'summary', link.evidence));
            evidence.append(item);
        }
        if (!review.links.length) evidence.append(element('p', 'muted', 'No dependencies are shown.'));
        host.append(evidence);
    }

    window.LineUpReview = { kinds, origins, element, sqlGraph, mapScope, reviewScope, layoutGraph, drawGraph, renderReview };
    const exported = document.getElementById('review-data');
    if (exported) renderReview(document.getElementById('review-content'), JSON.parse(exported.textContent));
})();
