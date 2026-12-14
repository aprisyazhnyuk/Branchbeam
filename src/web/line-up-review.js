/* Shared graph and review rendering for the editor and offline HTML viewer. */
(() => {
    'use strict';
    const kinds = {
        table: 'Table', view: 'View', rule: 'Business rule', measure: 'Measure',
        report: 'Report', dataset: 'Dataset', missing: 'Missing source',
    };
    const origins = { sql: 'From SQL', manual: 'Added by analyst', gap: 'Unresolved' };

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
        let width = 0, height = 0;
        for (const [level, column] of columns.entries()) {
            for (const id of column) {
                const x = 28 + level * 240, y = 28 + rows.get(id) * rowSpacing;
                positions.set(id, { x, y });
                width = Math.max(width, x + cardWidth + 32);
                height = Math.max(height, y + cardHeight + 44);
            }
        }
        return { positions, width, height, cardWidth, cardHeight };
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
        if (!onLink) svg.setAttribute('aria-hidden', 'true');
        const markerPrefix = 'arrow-' + host.id + '-';
        const defs = document.createElementNS(namespace, 'defs');
        for (const origin of Object.keys(origins)) {
            const marker = document.createElementNS(namespace, 'marker');
            marker.id = markerPrefix + origin;
            marker.setAttribute('viewBox', '0 0 10 10');
            marker.setAttribute('refX', '9');
            marker.setAttribute('refY', '5');
            marker.setAttribute('markerWidth', '6');
            marker.setAttribute('markerHeight', '6');
            marker.setAttribute('orient', 'auto');
            const tip = document.createElementNS(namespace, 'path');
            tip.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
            tip.setAttribute('class', 'arrow ' + origin);
            marker.append(tip);
            defs.append(marker);
        }
        svg.append(defs);

        function ports(endpoint, other) {
            const groups = new Map();
            for (const link of graph.links) {
                if (!groups.has(link[endpoint])) groups.set(link[endpoint], []);
                groups.get(link[endpoint]).push(link);
            }
            const offsets = new Map();
            for (const group of groups.values()) {
                group.sort((a, b) => positions.get(a[other]).y - positions.get(b[other]).y);
                const space = Math.min(10, 36 / Math.max(1, group.length - 1));
                group.forEach((link, index) =>
                    offsets.set(link, cardHeight / 2 + (index - (group.length - 1) / 2) * space));
            }
            return offsets;
        }
        const outputs = ports('source', 'target'), inputs = ports('target', 'source');
        for (const [index, link] of graph.links.entries()) {
            const source = positions.get(link.source), target = positions.get(link.target);
            const group = document.createElementNS(namespace, 'g');
            const path = document.createElementNS(namespace, 'path');
            const x = source.x + cardWidth, y = source.y + outputs.get(link);
            const endX = target.x, endY = target.y + inputs.get(link);
            const bend = Math.max(18, (endX - x) / 2);
            const gutter = Math.max(source.y, target.y) + cardHeight + 19;
            const d = endX > x
                ? ['M', x, y, 'C', x + bend, y, endX - bend, endY, endX, endY]
                : ['M', x, y, 'C', x + 25, y, x + 25, gutter, x, gutter,
                    'L', endX, gutter, 'Q', endX - 15, gutter, endX - 15, endY,
                    'L', endX, endY];
            path.setAttribute('d', d.join(' '));
            path.setAttribute('class', 'edge ' + link.origin);
            path.setAttribute('marker-end', 'url(#' + markerPrefix + link.origin + ')');
            group.append(path);
            if (onLink) {
                const hit = document.createElementNS(namespace, 'path');
                hit.setAttribute('d', d.join(' '));
                hit.setAttribute('class', 'edge-hit');
                const title = nodeById.get(link.source).label + ' → ' + nodeById.get(link.target).label;
                group.dataset.linkIndex = index;
                group.setAttribute('role', 'button');
                group.setAttribute('tabindex', '0');
                group.setAttribute('aria-label', title + ' · ' + origins[link.origin]);
                group.append(hit);
                group.addEventListener('click', event => onLink(index, event));
                group.addEventListener('keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onLink(index, event);
                });
                edges.set(index, { group, path });
            }
            svg.append(group);
        }
        canvas.append(svg);

        for (const node of graph.nodes) {
            const { x, y } = positions.get(node.id);
            const card = element(onSelect ? 'button' : 'div', 'card kind-' + node.kind);
            const sqlName = ['table', 'view', 'missing'].includes(node.kind) ? node.label.lastIndexOf('.') : -1;
            card.style.left = x + 'px';
            card.style.top = y + 'px';
            card.title = node.label;
            if (node.id === changedId) card.classList.add('changed');
            const caption = element('span', 'card-kind');
            caption.append(element('span', '', kinds[node.kind] || 'Object'));
            card.append(caption, element('span', 'card-name', node.label.slice(sqlName + 1)));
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
        const changed = byId.get(review.changedId);
        host.replaceChildren(element('h1', '', changed.label), element('p', 'summary', review.summary));
        const impact = element('section', 'review-section');
        impact.append(element('h2', '', 'Reports to review'));
        if (review.reports.length) {
            const list = element('ul', 'report-list');
            for (const id of review.reports) list.append(element('li', '', byId.get(id).label));
            impact.append(list);
        } else {
            impact.append(element('p', 'muted', 'No downstream reports are linked in this review.'));
        }
        const gaps = review.nodes.filter(node => node.kind === 'missing' || node.incomplete);
        if (gaps.length) {
            const alert = element('p', 'gap-notice', 'Verify incomplete dependencies for ' +
                gaps.map(node => node.label).join(', ') + '.');
            impact.append(alert);
        }
        host.append(impact, element('p', 'muted small',
            'This review covers dependencies from the imported SQL and links recorded by the analyst.'));
        const diagram = element('div', 'review-diagram');
        diagram.id = host.id + '-diagram';
        host.append(diagram);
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

    window.LineUpReview = { kinds, origins, element, sqlGraph, reviewScope, layoutGraph, drawGraph, renderReview };
    const exported = document.getElementById('review-data');
    if (exported) renderReview(document.getElementById('review-content'), JSON.parse(exported.textContent));
})();
