# npm-bundled-integrity

One project, `{"@isaacs/testing-bundledeps": "1.0.0", "@isaacs/testing-bundledeps-b": "1.0.0"}`:
`@isaacs/testing-bundledeps` bundles `-a` and `-b`, and `-b` is also a direct dependency, so
one package has a bundled copy and a regular copy.

- `npm-1.lock`: written by npm 6.14.18 (`npm install --ignore-scripts`). The bundled copies
  carry no `integrity` and no `resolved`; the regular copy of `-b` carries both.
- `npm-3.lock`: written by npm 11.21.3 (`npm install --ignore-scripts`). The bundled copies
  are `inBundle: true` entries.
