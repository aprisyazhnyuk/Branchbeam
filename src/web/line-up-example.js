/* The guided Echo Base example uses the same objects and links as an editable map. */
(() => {
    'use strict';
    const report = 'manual:echo-base-board';
    const measure = 'manual:echo-base-ready-transports';
    const rule = 'manual:echo-base-eligibility';
    const inventory = 'manual:echo-base-inventory';
    const view = 'echobase.dbo.departurechecks';
    const roster = 'echobase.dbo.transportstatus';
    const fuel = 'echobase.dbo.fuelchecks';
    const boarding = 'echobase.dbo.boardinglog';
    const review = {
        nodes: [
            { id: report, kind: 'report', label: 'Echo Base Evacuation Board' },
            { id: measure, kind: 'measure', label: 'Transports ready to depart' },
            { id: rule, kind: 'rule', label: 'Departure eligibility', description: 'Current rule: a transport is ready to depart once it is fueled.' },
            { id: inventory, kind: 'report', label: 'Hangar Inventory' },
        ],
        links: [
            { id: 'echo-base-measure-board', source: measure, target: report,
                evidence: 'The Evacuation Board displays this measure in the readiness card.' },
            { id: 'echo-base-rule-measure', source: rule, target: measure,
                evidence: 'The measure counts transports that meet the eligibility rule.' },
            { id: 'echo-base-checks-rule', source: view, target: rule,
                evidence: 'The rule reads fueled from DepartureChecks. The same view exposes boarding_confirmed for the proposed rule.' },
            { id: 'echo-base-view-inventory', source: view, target: inventory,
                evidence: 'Hangar Inventory lists all transports in DepartureChecks and does not use the eligibility rule.' },
        ],
        changedId: null,
        summary: '',
    };
    const steps = [
        { title: 'Your assignment', instruction: 'The Empire is approaching. Command needs to know how many transports are ready to leave. The Evacuation Board will show that number.',
            reveal: [report], focus: [report], next: 'Reveal the measure' },
        { title: 'Follow the report to its measure', instruction: 'Select the arrow to see where the board gets its readiness figure.',
            reveal: [measure], focus: [measure, report], next: 'Reveal the rule' },
        { title: 'Check what “ready” means', instruction: 'Select Departure eligibility to see the current rule. A fueled transport counts as ready.',
            reveal: [rule], focus: [rule, measure], next: 'Reveal the SQL view' },
        { title: 'Find the data behind the rule', instruction: 'DepartureChecks brings the fuel and boarding flags together, one row per transport.',
            reveal: [view], focus: [view, rule], next: 'Reveal the source tables' },
        { title: 'Inspect a SQL dependency', instruction: 'Select a source arrow to see which field the view gets from that table.',
            reveal: [roster, fuel, boarding], focus: [roster, fuel, boarding, view], next: 'Review a change' },
        { title: 'Trace a change to the rule', instruction: 'Command now counts a transport only once it is fueled and boarding is complete. Choose Trace impact on Departure eligibility, then record that change. Hangar Inventory uses the same view and stays outside the trace.',
            reveal: [inventory], focus: [rule, measure], next: 'Prepare the handoff' },
        { title: 'Hand off the review', instruction: 'Preview and download the review. Include this check in the handoff: a fueled transport with boarding still in progress should be excluded from the count.',
            reveal: [], focus: [measure, report], next: 'Finish walkthrough' },
    ];
    const sources = {
        [roster]: { evidence: 'TransportStatus supplies transport_id, the roster key for DepartureChecks.',
            icon: 'M4 16V9l2-4h12l2 4v7M4 10h16M4 16h16M6 16v3m12-3v3M7 13h2m6 0h2' },
        [fuel]: { evidence: 'FuelChecks supplies fueled. DepartureChecks joins the fuel check on transport_id.',
            icon: 'M4 21h11M6 21V4h7v17M6 11h7m0 3h2l2 3h2V9l-2-3' },
        [boarding]: { evidence: 'BoardingLog supplies boarding_confirmed. DepartureChecks joins the boarding check on transport_id.',
            icon: 'M16 20v-3a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v3m18 0v-3a4 4 0 0 0-3-4M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6m7-6a3 3 0 0 1 0 6' },
    };
    window.LineUpExample = { rule, view, review, steps, sources, changeStep: 5 };
})();
