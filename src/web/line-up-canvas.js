/* Map navigation and inspector positioning, independent of the project data. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

    function setupLineUpCanvas(onBlank, onCamera) {
        const host = $('author-graph');
        const menu = $('zoom-menu');
        let scene, layout, drag;
        let x = 0, y = 0, zoom = 1, fullFit = 1, space = false;
        let pointers = new Map(), pinch;

        function apply() {
            if (scene) scene.canvas.style.transform = 'translate(' + x + 'px, ' + y + 'px) scale(' + zoom + ')';
            $('zoom-percent').textContent = Number((zoom * 100).toFixed(1)) + '%';
            onCamera();
        }

        function setScene(next, nextLayout) {
            scene = next;
            layout = nextLayout;
            apply();
        }

        function fit(ids) {
            const positions = layout?.positions;
            if (!positions?.size) {
                x = y = 0;
                zoom = fullFit = 1;
                apply();
                return;
            }
            const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
            const focused = ids?.map(id => positions.get(id)).filter(Boolean);
            for (const point of focused?.length ? focused : positions.values()) {
                bounds.left = Math.min(bounds.left, point.x);
                bounds.right = Math.max(bounds.right, point.x + layout.cardWidth);
                bounds.top = Math.min(bounds.top, point.y);
                bounds.bottom = Math.max(bounds.bottom, point.y + layout.cardHeight);
            }
            const width = host.clientWidth, height = host.clientHeight;
            const panel = $('object-detail');
            const narrow = width <= 600;
            const insetTop = narrow ? Math.min(118, height * .2) : 0;
            const insetBottom = narrow && !panel.hidden ? panel.offsetHeight + 70 : 0;
            const visibleHeight = Math.max(height * .25, height - insetTop - insetBottom);
            const padX = Math.min(104, width * .08), padY = Math.min(100, visibleHeight * .18);
            zoom = Math.min(1, (width - padX * 2) / (bounds.right - bounds.left),
                (visibleHeight - padY * 2) / (bounds.bottom - bounds.top));
            if (!focused?.length) fullFit = zoom;
            x = width / 2 - zoom * (bounds.left + bounds.right) / 2;
            y = insetTop + visibleHeight / 2 - zoom * (bounds.top + bounds.bottom) / 2;
            apply();
        }

        function zoomAt(value, cx = host.clientWidth / 2, cy = host.clientHeight / 2) {
            const next = clamp(value, Math.min(.1, fullFit, zoom), 3);
            const ratio = next / zoom;
            x = cx - (cx - x) * ratio;
            y = cy - (cy - y) * ratio;
            zoom = next;
            apply();
        }

        function point(event) {
            const bounds = host.getBoundingClientRect();
            return { x: (event.clientX - bounds.left - x) / zoom,
                y: (event.clientY - bounds.top - y) / zoom };
        }

        function anchorRect(world) {
            const bounds = host.getBoundingClientRect();
            const left = bounds.left + x + world.x * zoom;
            const top = bounds.top + y + world.y * zoom;
            return { left, right: left, top, bottom: top };
        }

        function placeInspector(panel, anchor) {
            if (panel.hidden) return;
            const bounds = host.getBoundingClientRect(), panelWidth = panel.offsetWidth;
            const panelHeight = panel.offsetHeight, margin = 12, gap = 14;
            const w = bounds.width, h = bounds.height;
            const right = Math.max(margin, w - panelWidth - margin);
            const zoomTop = $('zoom-menu').parentElement.getBoundingClientRect().top - bounds.top;
            const bottom = Math.max(margin, Math.min(h - panelHeight - margin, zoomTop - panelHeight - gap));
            let left = right, top = bottom;
            const inView = anchor && anchor.right >= bounds.left && anchor.left <= bounds.right &&
                anchor.bottom >= bounds.top && anchor.top <= bounds.bottom;
            if (inView && w > 600) {
                const a = { left: anchor.left - bounds.left, right: anchor.right - bounds.left,
                    top: anchor.top - bounds.top, bottom: anchor.bottom - bounds.top };
                const trial = [
                    [a.right + gap, a.bottom + gap],
                    [a.left - panelWidth - gap, a.bottom + gap],
                    [a.right + gap, a.top - panelHeight - gap],
                    [a.left - panelWidth - gap, a.top - panelHeight - gap],
                    [a.right + gap, clamp(a.top, margin, bottom)],
                    [a.left - panelWidth - gap, clamp(a.top, margin, bottom)],
                    [clamp(a.left, margin, right), a.bottom + gap],
                    [clamp(a.left, margin, right), a.top - panelHeight - gap],
                ].find(([l, t]) => l >= margin && l <= right && t >= margin && t <= bottom);
                if (trial) [left, top] = trial;
            }
            panel.style.left = left + 'px';
            panel.style.top = top + 'px';
        }

        function stopDrag() {
            drag = null;
            host.classList.remove('panning');
        }

        // Two touch points zoom around their midpoint. Blank-space drags pan.
        host.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            if (event.pointerType === 'touch') pointers.set(event.pointerId, event);
            if (pointers.size === 2) {
                const [a, b] = pointers.values();
                const rect = host.getBoundingClientRect();
                pinch = {
                    distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
                    zoom, point: point({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }),
                    left: rect.left, top: rect.top,
                };
                stopDrag();
                for (const id of pointers.keys()) host.setPointerCapture(id);
                event.preventDefault();
                return;
            }
            if (pinch || (!space && event.target.closest('[data-object-id], [data-link-index]'))) return;
            drag = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x, y, moved: false };
            host.focus({ preventScroll: true });
            host.setPointerCapture(event.pointerId);
            if (space) event.preventDefault();
        });
        host.addEventListener('pointermove', event => {
            if (pointers.has(event.pointerId)) pointers.set(event.pointerId, event);
            if (pinch && pointers.size === 2) {
                const [a, b] = pointers.values();
                const ratio = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.distance;
                zoom = clamp(pinch.zoom * ratio, Math.min(.1, fullFit), 3);
                x = (a.clientX + b.clientX) / 2 - pinch.left - pinch.point.x * zoom;
                y = (a.clientY + b.clientY) / 2 - pinch.top - pinch.point.y * zoom;
                apply();
                return;
            }
            if (drag?.id !== event.pointerId) return;
            const dx = event.clientX - drag.sx, dy = event.clientY - drag.sy;
            if (Math.abs(dx) + Math.abs(dy) >= 4) drag.moved = true;
            if (!drag.moved) return;
            host.classList.add('panning');
            x = drag.x + dx;
            y = drag.y + dy;
            apply();
        });
        function release(event) {
            pointers.delete(event.pointerId);
            if (pointers.size < 2) pinch = null;
            if (drag?.id !== event.pointerId) return;
            const blankClick = !drag.moved && !space && event.type === 'pointerup';
            stopDrag();
            if (blankClick) onBlank();
        }
        host.addEventListener('pointerup', release);
        host.addEventListener('pointercancel', release);
        host.addEventListener('lostpointercapture', release);
        host.addEventListener('wheel', event => {
            if (!layout?.positions.size) return;
            event.preventDefault();
            const rect = host.getBoundingClientRect();
            const speed = event.deltaMode ? .032 : .002;
            zoomAt(zoom * Math.exp(-event.deltaY * speed),
                event.clientX - rect.left, event.clientY - rect.top);
        }, { passive: false });
        host.addEventListener('keydown', event => {
            if (event.target !== host) return;
            const steps = { ArrowLeft: [36, 0], ArrowRight: [-36, 0], ArrowUp: [0, 36], ArrowDown: [0, -36] };
            const move = steps[event.key];
            if (move) {
                event.preventDefault();
                x += move[0];
                y += move[1];
                apply();
            } else if (event.key === '+' || event.key === '-') {
                event.preventDefault();
                zoomAt(zoom * (event.key === '+' ? 1.2 : 1 / 1.2));
            }
        });
        document.addEventListener('keydown', event => {
            if (event.code !== 'Space' || (event.target !== host && event.target !== document.body)) return;
            event.preventDefault();
            space = true;
            host.classList.add('pan-ready');
        });
        function endSpace() {
            space = false;
            host.classList.remove('pan-ready');
        }
        window.addEventListener('keyup', event => { if (event.code === 'Space') endSpace(); });
        window.addEventListener('blur', () => { endSpace(); stopDrag(); });
        $('zoom-in').addEventListener('click', () => zoomAt(zoom * 1.2));
        $('zoom-out').addEventListener('click', () => zoomAt(zoom / 1.2));
        $('zoom-reset').addEventListener('click', () => { menu.open = false; zoomAt(1); });
        $('fit-all').addEventListener('click', () => { menu.open = false; fit(); });
        new ResizeObserver(onCamera).observe(host);
        return { setScene, fit, point, anchorRect, placeInspector };
    }

    window.setupLineUpCanvas = setupLineUpCanvas;
})();
