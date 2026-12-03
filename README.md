# SQL Server Execution Plan Viewer

A static, single page viewer for Microsoft SQL Server execution plans (`.sqlplan` / ShowPlan XML).
It is meant to be hosted on GitHub Pages and to stay usable on very large plans: zoom and pan,
cost coloring, optional info boxes inside the operators and a statistics panel at the bottom.

![Overview of a 119 operator plan, colored by estimated cost](screenshots/overview.png)

## Your plan stays on your machine

- The plan is parsed and drawn by JavaScript in your browser tab. There is no backend.
- Nothing is uploaded, logged or sent anywhere. No analytics, no CDN, no fonts or scripts from other sites.
- The page ships a Content-Security-Policy (`connect-src 'self'`, `default-src 'none'`), so the browser itself
  blocks any request to another origin. The only requests are for the page's own files and the bundled examples.
- The only thing stored is your view preferences (coloring, info boxes, panel height) in `localStorage`.
- It also works when you open `index.html` straight from disk, fully offline.

## What it is based on

The plan rendering (operator layout, icons, arrows, tooltip contents) is done by
[html-query-plan](https://github.com/JustinPealing/html-query-plan) by Justin Pealing (MIT). It is used unmodified,
a built copy is in `vendor/html-query-plan`.

html-query-plan is an XSLT 1.0 stylesheet at its core. Current Chrome versions no longer have a built in
`XSLTProcessor`, so the page also bundles [xslt-polyfill](https://github.com/mfreed7/xslt_polyfill) by Mason Freed
(BSD-3-Clause, libxslt compiled to WebAssembly). It is only activated when the browser has no native XSLT support.

Everything else (zoom and pan, coloring, info boxes, tooltips handling, statistics) is the plain JavaScript in `js/app.js`.
There is no build step.

## Using it

Load a plan in any of these ways:

- **Open file** - a `.sqlplan` or `.xml` file (UTF-8 or UTF-16, as saved by SSMS)
- **Drag and drop** a file anywhere on the page
- **Paste** the XML with Ctrl+V / Cmd+V, or use the *Paste XML* dialog
- pick one of the bundled **examples**

Getting the plan XML out of SQL Server:

- SSMS: enable *Include Actual Execution Plan*, run the query, right click the plan and choose
  *Show Execution Plan XML* or *Save Execution Plan As*
- T-SQL: `SET STATISTICS XML ON` (actual plan) or `SET SHOWPLAN_XML ON` (estimated plan, the query is not run)
- from the plan cache: `sys.dm_exec_query_plan` / Query Store

### Navigating large plans

| Action | How |
| --- | --- |
| Pan | drag with the mouse, mouse wheel / two finger scroll, arrow keys |
| Zoom | Ctrl / Cmd + wheel, trackpad pinch, the `-` / `+` buttons or keys |
| Whole plan | *Fit* button or `F` |
| Actual size | *100%* button or `0` |
| Operator details | hover for a tooltip, click to pin it (text can be selected), `Esc` or click elsewhere to close |
| Jump to an operator | click a row in the statistics panel |

A plan that does not fit on screen opens zoomed out, so the colored hot spots are visible first.

### Coloring

*Color by* paints every operator from white (0%) over yellow and orange to red (50% and more) and outlines the
most expensive operator of each statement.

- **estimated cost** - the operator's own estimated cost as a share of the statement's cost. Same number as the
  `Cost: n%` label. As in SSMS, the shares can add up to more than 100% in plans with row goals.
- **actual time** - the operator's own elapsed time as a share of the statement's elapsed time. Only available for
  actual plans from SQL Server 2014 SP2 / 2016 or later. Row mode operators report time including their children,
  so the child time is subtracted, which is an approximation (parallel plans in particular).

### Info boxes

*Info boxes* adds a small box into every operator, so the important parts are readable without hovering:

- **predicates** - seek predicates, residual predicates, join columns (hash keys, merge columns, outer references),
  group by, order by, TOP expressions, computed expressions and warnings
- **predicates + stats** - additionally actual vs estimated rows (highlighted when off by 10x or more), rows read,
  executions, elapsed time and logical reads

![Info boxes with predicates and runtime statistics, colored by actual time](screenshots/info-boxes.png)

### Statistics panel

The panel at the bottom aggregates the whole plan. Columns can be sorted, clicking a row scrolls to the operator.

- **Summary** - plan type, server version, total cost, elapsed / CPU / compile time, memory grant, reads, and the
  operators worth a look (most expensive, slowest, most reads, worst row estimate)
- **Operators** - every operator with cost, estimated and actual rows, rows read, executions, self time, reads
- **By operator type** - the same numbers grouped by operator
- **Tables and indexes** - which tables and indexes are used, by which kind of access, and how much they cost
- **Warnings** - spills, implicit conversions, missing statistics, memory grant warnings and so on
- **Missing indexes** - the optimizer's index suggestions as `CREATE INDEX` statements
- **Statements** - one row per statement for batches and stored procedures
- **Waits** - wait statistics recorded in actual plans

![Pinned tooltip and the warnings tab on a sort that spilled to tempdb](screenshots/tooltip-warnings.png)

## Examples

The plans in `examples/` are real plans captured from SQL Server 2022 (Developer edition in Docker) against a small
generated shop database: 50k customers, 300k orders, about 1M order lines, a heap, a columnstore copy, a view and a
stored procedure. Each `.sqlplan` has the query that produced it next to it.

| Plan | Query | Kind | Operators | What it shows |
| --- | --- | --- | --- | --- |
| [Index seek + key lookup](examples/01-index-seek-key-lookup.sqlplan) | [sql](examples/01-index-seek-key-lookup.sql) | actual | 3 | Nonclustered index seek on CustomerId, key lookup into the clustered index with a residual predicate on OrderDate. |
| [Clustered index scan with a missing index](examples/02-scan-missing-index.sqlplan) | [sql](examples/02-scan-missing-index.sql) | actual | 3 | No index on OrderLines.ProductId, so the whole table is scanned and the optimizer suggests an index. |
| [Five table join, aggregate, TOP](examples/03-join-aggregate-top.sqlplan) | [sql](examples/03-join-aggregate-top.sql) | actual | 26 | Revenue per customer for one department in 2024. Joins, a hash aggregate and a Top N sort. |
| [Parallel hash joins](examples/04-parallel-hash-join.sqlplan) | [sql](examples/04-parallel-hash-join.sql) | actual | 13 | Whole table aggregation with a parallel plan - Gather Streams, an adaptive join and hash joins running in batch mode. |
| [Window functions](examples/05-window-functions.sqlplan) | [sql](examples/05-window-functions.sql) | actual | 19 | ROW_NUMBER, LAG and a running total per customer - Segment, Sequence Project and Window Spool operators. |
| [Columnstore, batch mode](examples/06-columnstore-batch-mode.sqlplan) | [sql](examples/06-columnstore-batch-mode.sql) | actual | 9 | Aggregation over a clustered columnstore index. The scan, the joins and the aggregate run in batch mode. |
| [Implicit conversion warning](examples/07-implicit-conversion-warning.sqlplan) | [sql](examples/07-implicit-conversion-warning.sql) | actual | 1 | A varchar column compared to an int literal. CONVERT_IMPLICIT on the column prevents a seek and raises a plan warning. |
| [Sort spilling to tempdb](examples/08-sort-spill.sqlplan) | [sql](examples/08-sort-spill.sql) | actual | 2 | The plan is optimized for a parameter value that matches no rows, but runs with one that matches 200000. The sort memory grant is far too small and it spills to tempdb. |
| [Heap with RID lookup](examples/09-heap-rid-lookup.sqlplan) | [sql](examples/09-heap-rid-lookup.sql) | actual | 3 | Payments is a heap. The nonclustered index is used for the seek and the remaining columns come from RID lookups. |
| [Recursive CTE](examples/10-recursive-cte.sqlplan) | [sql](examples/10-recursive-cte.sql) | actual | 23 | Walks the category hierarchy with a recursive CTE (Index Spool and Table Spool), then joins products and order lines. |
| [UPDATE with a join](examples/11-update-with-join.sqlplan) | [sql](examples/11-update-with-join.sql) | actual | 13 | Data modification plan - recomputes order totals for one country. Runs inside a transaction that is rolled back. |
| [MERGE upsert](examples/12-merge-upsert.sqlplan) | [sql](examples/12-merge-upsert.sql) | actual | 16 | MERGE into a summary table from an aggregated source. A wide modification plan with many operators. |
| [Stored procedure, several statements](examples/13-stored-procedure.sqlplan) | [sql](examples/13-stored-procedure.sql) | actual | 30 | One EXEC produces a plan per statement inside the procedure (existence check, SELECT INTO a temp table, index build, two reports). |
| [Complex report (large plan)](examples/14-complex-report.sqlplan) | [sql](examples/14-complex-report.sql) | actual | 119 | Recursive CTE, a view, window functions, OUTER APPLY, EXISTS / NOT EXISTS and three UNION ALL branches. Good for trying zoom, coloring and the info boxes. |
| [Estimated plan (DELETE, not executed)](examples/15-estimated-delete.sqlplan) | [sql](examples/15-estimated-delete.sql) | estimated | 13 | Captured with SET SHOWPLAN_XML ON, so the statement is only compiled. No actual row counts or timings in this one. |

An example can be linked directly: `index.html#example=14-complex-report.sqlplan`.

Two of the queries, to give an idea:

```sql
-- 01: index seek + key lookup
SELECT o.OrderId, o.OrderDate, o.Status, o.TotalAmount
FROM dbo.Orders AS o
WHERE o.CustomerId = 4242
  AND o.OrderDate >= '2024-01-01';
```

```sql
-- 08: sort spilling to tempdb
DECLARE @minQuantity int = 1;

SELECT ol.OrderLineId, ol.OrderId, ol.ProductId, ol.Quantity, ol.UnitPrice
FROM dbo.OrderLines AS ol
WHERE ol.Quantity >= @minQuantity
  AND ol.OrderId <= 60000
ORDER BY ol.UnitPrice DESC, ol.Quantity DESC, ol.OrderLineId
OPTION (OPTIMIZE FOR (@minQuantity = 100), MAXDOP 1);
```

### Regenerating the examples

Needs Docker, Python 3 and `pymssql`. The SQL Server image is amd64 only, on Apple Silicon it runs emulated.

```sh
export MSSQL_SA_PASSWORD='<a strong password>'
docker run --platform linux/amd64 -d --name qp-mssql \
  -e ACCEPT_EULA=Y -e MSSQL_PID=Developer -e MSSQL_SA_PASSWORD="$MSSQL_SA_PASSWORD" \
  -p 127.0.0.1:14333:1433 mcr.microsoft.com/mssql/server:2022-latest

python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt
.venv/bin/python scripts/generate_plans.py --setup   # creates the QpDemo database, then runs every examples/*.sql
.venv/bin/python scripts/generate_plans.py 08- 14-   # later: only regenerate some of them

docker rm -f qp-mssql
```

`scripts/setup.sql` creates the schema and deterministic data, `scripts/generate_plans.py` runs each
`examples/*.sql` with `SET STATISTICS XML ON` (or `SET SHOWPLAN_XML ON` when the file has a `-- plan: estimated`
line), writes the `.sqlplan` next to it and refreshes `examples/index.json`, which feeds the examples dropdown.
To add an example, drop a new `.sql` file with `-- title:` and `-- description:` header lines into `examples/`.

## Hosting on GitHub Pages

The repository root is the site, nothing has to be built.

1. Push the repository to GitHub.
2. *Settings - Pages - Build and deployment*: source *Deploy from a branch*, pick the branch and the `/ (root)` folder.
3. The viewer is then served at `https://<user>.github.io/<repository>/`.

`.nojekyll` is there so that GitHub Pages serves the files as they are.

## Running locally

Open `index.html` in a browser. Everything works except the examples dropdown, because browsers do not allow
fetching neighbouring files from `file://`. To have the examples too, serve the folder:

```sh
python3 -m http.server 8000
```

and open `http://localhost:8000/`.

## Repository layout

```
index.html              the page
css/app.css             page styles
js/app.js               viewer logic (zoom, coloring, info boxes, tooltips, statistics)
js/polyfill-config.js   makes the XSLT polyfill load only when it is needed
vendor/                 html-query-plan and xslt-polyfill, unmodified, with their licenses
examples/               example plans, their queries and index.json
scripts/                demo database and plan generation
screenshots/            images for this readme
```

## Notes and limits

- Tested with Chrome 158 (through the XSLT polyfill) against the 15 examples here and the 55 test plans of
  html-query-plan, including cursor plans. Browsers that still have native XSLT use it directly.
- Operator self time and the cost shares are derived numbers, see *Coloring* above.
- Touch screens can pan, but pinch zoom is only wired up for trackpads (use the zoom buttons).
- The operator icons come from html-query-plan and are adapted from the Fat Cow "Farm Fresh" icon set.
