# Branchbeam

Branchbeam is a browser-based editor for data lineage and change impact reviews. Import T-SQL, map the reports and business logic that depend on it, and export a review someone else can open in a browser.

[Open the pilot](https://branchbeam.online/) · [Report a bug or suggest a feature](https://github.com/aprisyazhnyuk/Branchbeam/issues/new) · [Contribute](CONTRIBUTING.md)

## Try the pilot

- **Load Echo Base example** walks through a fictional evacuation report. Trace the report back to its measure, business rule, and source tables. Then record a proposed rule change and export its impact review. The walkthrough runs in a separate session from your autosaved work.
- **New project** starts with a measure, report, business rule, dataset, or T-SQL import. Import supports SQL Server table and view definitions and supported `INSERT … SELECT` mappings.
- **Download project** in the project menu downloads an editable JSON file. Choose **Open project** on the welcome screen or in the project menu and select your saved JSON file. **New project** → **Open saved project** also works.

## Share a read-only HTML file

- **Share map** in the project menu previews the entire map, including disconnected objects and all dependency evidence. No proposed change is required. **Include object descriptions** starts unchecked each time. Choose **Download map HTML** to save `Branchbeam-map.html`.
- **Preview review** shows the impact of a proposed change. Trace an object and enter the change to see the affected reports and relevant dependencies. This review excludes object descriptions.

Both files open offline. Check evidence and any included descriptions for sensitive details before sharing. Neither export includes the imported SQL files.

SQL analysis runs in the browser through the bundled WebAssembly runtime. Branchbeam does not send SQL or project data to a server. The scope of an impact review depends on the SQL and dependencies you add.

## Build locally

Use Python 3.10 or later. The repository includes the pinned runtime and parser needed to build the editor.

```sh
python3 scripts/build.py
```

Open `outputs/Branchbeam.html` in Chrome. The standalone build works offline. To run the browser tests with Node.js and Chrome installed:

```sh
node --test tests/line-up.test.mjs
```

Set `CHROME_BIN` if Chrome is installed at a different path. For a Pages release, run `python3 scripts/build.py docs/index.html` and commit the result. GitHub Pages publishes `main` from `/docs`.

See [DESIGN.md](DESIGN.md) for the shared visual rules for the editor and offline review.

## License and credit

Branchbeam’s project-owned code, documentation, examples, and artwork are source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Its terms permit noncommercial use, modification, and redistribution. Commercial licensing requires separate permission. Contact [Anton Prisiazhniuk](https://github.com/aprisyazhnyuk) to discuss it.

Branchbeam uses [SQLGlot](https://github.com/tobymao/sqlglot) to parse SQL. [Pyodide](https://pyodide.org/) runs [CPython](https://github.com/python/cpython) in the browser so the editor can analyze SQL offline. See the [project notice](NOTICE) and [third-party licenses](vendor/THIRD_PARTY_NOTICES.txt).

The Echo Base exercise is an independent, fictional example with synthetic SQL and original icons. Branchbeam is unaffiliated with Lucasfilm or Disney.
