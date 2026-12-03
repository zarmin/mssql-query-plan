# Third party code

Both libraries are used unmodified. Their licenses are next to the files.

| Folder | What | Version | License |
| --- | --- | --- | --- |
| `html-query-plan/` | [html-query-plan](https://github.com/JustinPealing/html-query-plan) by Justin Pealing - renders the plan (XSLT, icons, arrows) | 2.6.1, built from commit `975fec2` with `NODE_ENV=production npx webpack` | MIT |
| `xslt-polyfill/` | [xslt-polyfill](https://github.com/mfreed7/xslt_polyfill) by Mason Freed - libxslt compiled to WebAssembly, used only when the browser has no native `XSLTProcessor` | 1.0.38, `xslt-polyfill.min.js` from the npm package | BSD-3-Clause |

The operator icons in `html-query-plan/qp_icons.png` are adapted from the Fat Cow "Farm Fresh" web icons (see the html-query-plan readme).
