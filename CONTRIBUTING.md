# Contributing to Branchbeam

## Suggest a change

Use [GitHub Issues](https://github.com/aprisyazhnyuk/Branchbeam/issues) for feature ideas and bug reports. Describe the lineage task you were trying to complete and what you expected to happen. For bugs, include the browser, steps to reproduce, and a minimal synthetic SQL example when relevant. Keep employer data, credentials, and production project exports out of public issues and pull requests.

## Submit a pull request

1. For a larger change, open an issue first to discuss the behavior and scope.
2. Fork the repository and make a focused change on a branch.
3. Build with `python3 scripts/build.py` and run `node --test tests/line-up.test.mjs`.
4. Describe the behavior and tests in your pull request. Use synthetic fixtures. The maintainer rebuilds the Pages artifact for releases.

By submitting a contribution for inclusion, you confirm that you have the right to submit it for distribution under the repository’s [license](LICENSE), with third-party material identified and accompanied by its applicable notices. A separate commercial license for a contribution requires the contributor’s permission. For public discussions, keep feedback specific and respectful.
