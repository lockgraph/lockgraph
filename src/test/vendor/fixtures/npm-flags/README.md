# npm-flags

One project (`package.json`) whose packages cover every npm 6 flag case:

- `ms` is a production dependency;
- `debug` and `chalk` are dev dependencies, with their own dependencies;
- `is-number` is an optional dependency;
- `supports-color` is both an optional dependency and a dependency of the dev-only `chalk`;
- `@isaacs/testing-bundledeps` bundles `-a`, which brings `-b` into the bundle.

Both locks were written with `npm install --package-lock-only --ignore-scripts` from the
public registry on 2026-12-13:

- `npm-1.lock`: npm 6.14.18. `supports-color` and `has-flag` carry neither `dev` nor
  `optional`, because each is reachable both from a production path (the optional root
  dependency) and through a non-optional edge (from `chalk`). The bundled copies carry
  `bundled` only, with no `integrity` or `resolved`.
- `npm-3.lock`: npm 11.21.3 (`--lockfile-version=3`). The same tree, where npm 11 writes
  `devOptional` for `supports-color` and `has-flag`.
