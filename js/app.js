/*
 * Execution plan viewer - everything in here runs in the browser tab.
 * Rendering of the plan itself is done by html-query-plan (QP.showPlan / QP.drawLines),
 * this file adds zoom and pan, coloring, in-node info boxes, tooltips and the statistics panel.
 */
(function () {
    'use strict';

    var NODE_TAGS = { RelOp: 1, StmtSimple: 1, StmtUseDb: 1, StmtCond: 1, StmtCursor: 1, Operation: 1 };
    var NOT_SPEC = { OutputList: 1, Warnings: 1, MemoryFractions: 1, RunTimeInformation: 1, RunTimePartitionSummary: 1, InternalInfo: 1, MemoryGrant: 1 };
    var SCAN_OPS = { EQ: '=', LT: '<', GT: '>', LE: '<=', GE: '>=', NE: '<>' };
    var VERSIONS = { 17: '2025', 16: '2022', 15: '2019', 14: '2017', 13: '2016', 12: '2014', 11: '2012', 10: '2008' };
    var MIN_SCALE = 0.03;
    var MAX_SCALE = 3;
    var TOOLTIP_DELAY = 350;

    function $(id) { return document.getElementById(id); }

    var viewport = $('viewport');
    var canvas = $('canvas');
    var planEl = $('plan');
    var tooltip = $('tooltip');
    var statsEl = $('stats');

    var settings = loadSettings();
    var view = { scale: 1, x: 0, y: 0 };
    var plan = null;
    var examples = [];
    var statsTab = 'summary';

    // ---------------------------------------------------------------- settings

    function loadSettings() {
        var s = { color: 'cost', info: 'off', stats: true, statsHeight: 260 };
        try {
            var saved = JSON.parse(localStorage.getItem('plan-viewer-settings') || '{}');
            Object.keys(s).forEach(function (k) { if (typeof saved[k] === typeof s[k]) s[k] = saved[k]; });
        } catch (e) { /* storage not available, defaults are fine */ }
        return s;
    }

    function saveSettings() {
        try { localStorage.setItem('plan-viewer-settings', JSON.stringify(settings)); } catch (e) { /* ignore */ }
    }

    // ---------------------------------------------------------------- xml helpers

    function kids(el, name) {
        var out = [];
        if (!el) return out;
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
            if (!name || c.localName === name) out.push(c);
        }
        return out;
    }

    function kid(el, name) {
        for (var c = el && el.firstElementChild; c; c = c.nextElementSibling) {
            if (c.localName === name) return c;
        }
        return null;
    }

    function attr(el, name) {
        return el && el.hasAttribute(name) ? el.getAttribute(name) : null;
    }

    function num(el, name) {
        var v = attr(el, name);
        if (v === null) return null;
        v = parseFloat(v);
        return isNaN(v) ? null : v;
    }

    function isTrue(v) { return v === '1' || v === 'true'; }

    // ---------------------------------------------------------------- formatting

    function strip(s) {
        return (s || '').replace(/\[([^\]]*)\]/g, '$1').replace(/_{5,}[0-9A-Fa-f]+$/, '');
    }

    function fmtInt(v) {
        return v === null || v === undefined ? '' : Math.round(v).toLocaleString('en-US');
    }

    function fmtRows(v) {
        if (v === null || v === undefined) return '';
        if (v >= 100 || v === Math.round(v)) return fmtInt(v);
        return String(Number(v.toPrecision(3)));
    }

    function fmtCost(v) {
        if (v === null || v === undefined) return '';
        if (v === 0) return '0';
        return v >= 100 ? fmtInt(v) : String(Number(v.toPrecision(3)));
    }

    function fmtPct(v) {
        if (v === null || v === undefined) return '';
        var p = v * 100;
        return (p >= 10 || p === 0 ? p.toFixed(0) : p.toFixed(1)) + '%';
    }

    function fmtMs(v) {
        if (v === null || v === undefined) return '';
        if (v >= 60000) return (v / 60000).toFixed(1) + ' min';
        if (v >= 1000) return (v / 1000).toFixed(2) + ' s';
        return fmtInt(v) + ' ms';
    }

    function fmtKb(v) {
        if (v === null || v === undefined) return '';
        return v >= 10240 ? fmtInt(v / 1024) + ' MB' : fmtInt(v) + ' KB';
    }

    function trunc(s, n) {
        return s.length > n ? s.slice(0, n - 1) + '…' : s;
    }

    // "[db].[dbo].[Orders].[OrderDate] as [o].[OrderDate]>=..." becomes "o.OrderDate>=..."
    function cleanExpr(s) {
        return (s || '')
            .replace(/(?:\[[^\]]+\]\.){1,3}\[[^\]]+\] as (\[[^\]]+\]\.\[[^\]]+\])/g, '$1')
            .replace(/\[[^\]]+\]\.\[[^\]]+\]\.(\[[^\]]+\]\.\[[^\]]+\])/g, '$1')
            .replace(/\[([A-Za-z_#@][\w#@$ ]*)\]/g, '$1')
            .replace(/_{5,}[0-9A-Fa-f]+/g, '')
            .replace(/\s+/g, ' ');
    }

    function colName(c) {
        var t = attr(c, 'Alias') || attr(c, 'Table');
        var col = attr(c, 'Column') || '';
        return strip(t ? t + '.' + col : col);
    }

    function cols(parent) {
        return kids(parent, 'ColumnReference').map(colName);
    }

    function scalar(parent) {
        var op = kid(parent, 'ScalarOperator');
        var s = attr(op, 'ScalarString');
        return s ? cleanExpr(s) : null;
    }

    function objectName(o) {
        return strip([attr(o, 'Schema'), attr(o, 'Table')].filter(Boolean).join('.'));
    }

    // ---------------------------------------------------------------- model

    function collectNodes(el, out) {
        if (NODE_TAGS[el.localName]) out.push(el);
        else kids(el).forEach(function (c) { collectNodes(c, out); });
        return out;
    }

    // Mirrors the XSLT (select="*/*" plus the built-in recursion through non-node elements),
    // so the HTML tree and the XML tree can be walked side by side.
    function xmlChildren(el) {
        var out = [];
        kids(el).forEach(function (c) {
            kids(c).forEach(function (g) { collectNodes(g, out); });
        });
        return out;
    }

    function childTrs(parent) {
        return [].filter.call(parent ? parent.children : [], function (e) {
            return e.classList.contains('qp-tr');
        });
    }

    function buildModel(doc, root, name) {
        var m = {
            name: name, doc: doc, nodes: [], ops: [], statements: [], byEl: new Map(), lineOf: new WeakMap(),
            partial: false, hasRuntime: false, hasTime: false
        };
        var topXml = [];
        kids(doc.documentElement, 'BatchSequence').forEach(function (bs) {
            kids(bs, 'Batch').forEach(function (b) {
                kids(b, 'Statements').forEach(function (s) {
                    kids(s).forEach(function (st) { collectNodes(st, topXml); });
                });
            });
        });
        var topTr = childTrs(root);
        if (topTr.length !== topXml.length) m.partial = true;

        function walk(tr, xml, parent, stmt) {
            var n = { el: tr.querySelector('.qp-node'), xml: xml, parent: parent, children: [], isOp: xml.localName === 'RelOp' };
            n.stmt = n.isOp && stmt ? stmt : n;
            n.label = n.el.children[1] ? n.el.children[1].textContent.trim() : xml.localName;
            m.nodes.push(n);
            m.byEl.set(n.el, n);
            if (n.isOp) { describeOp(n); m.ops.push(n); n.stmt.ops.push(n); }
            else { describeStatement(n); n.index = m.statements.push(n); }
            var trs = childTrs(tr.children[1]);
            var xmls = xmlChildren(xml);
            if (trs.length !== xmls.length) m.partial = true;
            for (var i = 0; i < Math.min(trs.length, xmls.length); i++) {
                n.children.push(walk(trs[i], xmls[i], n, n.stmt));
            }
            return n;
        }

        for (var i = 0; i < Math.min(topTr.length, topXml.length); i++) walk(topTr[i], topXml[i], null, null);

        m.statements.forEach(function (s) {
            var cum = 0;
            s.children.forEach(function (c) { if (c.isOp) cum += timing(c); });
            s.timeRef = s.elapsed || cum || 0;
            s.actual = s.ops.some(function (o) { return o.rt; });
            if (s.actual) m.hasRuntime = true;
            if (s.ops.some(function (o) { return o.self !== null; })) m.hasTime = true;
        });
        m.totalCost = m.statements.reduce(function (a, s) { return a + s.totalCost; }, 0);
        return m;
    }

    function describeStatement(s) {
        var x = s.xml;
        var qp = kid(x, 'QueryPlan') || kid(kid(x, 'Condition'), 'QueryPlan');
        s.qp = qp;
        s.ops = [];
        s.text = (attr(x, 'StatementText') || '').trim();
        s.type = attr(x, 'StatementType') || attr(x, 'OperationType') || x.localName;
        var rootOp = kid(qp, 'RelOp');
        s.totalCost = num(rootOp, 'EstimatedTotalSubtreeCost');
        if (s.totalCost === null) s.totalCost = num(x, 'StatementSubTreeCost') || 0;
        var qts = kid(qp, 'QueryTimeStats');
        s.elapsed = num(qts, 'ElapsedTime');
        s.cpu = num(qts, 'CpuTime');
        var mg = kid(qp, 'MemoryGrantInfo');
        s.memGranted = num(mg, 'GrantedMemory');
        if (s.memGranted === null) s.memGranted = num(qp, 'MemoryGrant');
        s.memUsed = num(mg, 'MaxUsedMemory');
        s.dop = num(qp, 'DegreeOfParallelism');
        s.compileMs = num(qp, 'CompileTime');
        s.warnings = warningsOf(kid(qp, 'Warnings'));
        s.missing = [];
        kids(kid(qp, 'MissingIndexes'), 'MissingIndexGroup').forEach(function (g) {
            kids(g, 'MissingIndex').forEach(function (mi) {
                var keys = [], inc = [];
                kids(mi, 'ColumnGroup').forEach(function (cg) {
                    var names = kids(cg, 'Column').map(function (c) { return attr(c, 'Name'); });
                    if (attr(cg, 'Usage') === 'INCLUDE') inc = inc.concat(names); else keys = keys.concat(names);
                });
                var table = attr(mi, 'Table') || '';
                var sql = 'CREATE NONCLUSTERED INDEX [IX_' + strip(table) + '_' + keys.map(strip).join('_') + '] ON ' +
                    (attr(mi, 'Schema') || '[dbo]') + '.' + table + ' (' + keys.join(', ') + ')' +
                    (inc.length ? ' INCLUDE (' + inc.join(', ') + ')' : '');
                s.missing.push({ impact: num(g, 'Impact'), sql: sql });
            });
        });
    }

    function describeOp(n) {
        var x = n.xml;
        n.physical = attr(x, 'PhysicalOp') || '';
        n.logical = attr(x, 'LogicalOp') || '';
        n.estRows = num(x, 'EstimateRows') || 0;
        n.estExecs = (num(x, 'EstimateRebinds') || 0) + (num(x, 'EstimateRewinds') || 0) + 1;
        n.estRowsAll = n.estRows * n.estExecs;
        n.subtree = num(x, 'EstimatedTotalSubtreeCost') || 0;
        var childCost = 0;
        kids(x).forEach(function (c) {
            kids(c, 'RelOp').forEach(function (r) { childCost += num(r, 'EstimatedTotalSubtreeCost') || 0; });
        });
        n.cost = Math.max(0, n.subtree - childCost);
        n.spec = kids(x).filter(function (c) { return !NOT_SPEC[c.localName]; })[0] || null;
        n.objects = kids(n.spec, 'Object');
        n.warnings = warningsOf(kid(x, 'Warnings'));
        n.self = null;
        n.rt = null;
        var threads = kids(kid(x, 'RunTimeInformation'), 'RunTimeCountersPerThread');
        if (threads.length) {
            var rt = { rows: 0, rowsRead: null, execs: 0, elapsed: null, cpu: null, logical: null, physical: null, batch: false };
            threads.forEach(function (t) {
                rt.rows += num(t, 'ActualRows') || 0;
                rt.execs += num(t, 'ActualExecutions') || 0;
                var v;
                if ((v = num(t, 'ActualRowsRead')) !== null) rt.rowsRead = (rt.rowsRead || 0) + v;
                if ((v = num(t, 'ActualElapsedms')) !== null) rt.elapsed = Math.max(rt.elapsed || 0, v);
                if ((v = num(t, 'ActualCPUms')) !== null) rt.cpu = (rt.cpu || 0) + v;
                if ((v = num(t, 'ActualLogicalReads')) !== null) rt.logical = (rt.logical || 0) + v + (num(t, 'ActualLobLogicalReads') || 0);
                if ((v = num(t, 'ActualPhysicalReads')) !== null) rt.physical = (rt.physical || 0) + v;
                if (attr(t, 'ActualExecutionMode') === 'Batch') rt.batch = true;
            });
            n.rt = rt;
        }
    }

    // Row mode operators report elapsed time including their children, batch mode operators only their own.
    function timing(n) {
        var childCum = 0;
        n.children.forEach(function (c) { if (c.isOp) childCum += timing(c); });
        if (!n.rt || n.rt.elapsed === null) return childCum;
        if (n.rt.batch) {
            n.self = n.rt.elapsed;
            return n.rt.elapsed + childCum;
        }
        n.self = Math.max(0, n.rt.elapsed - childCum);
        return n.rt.elapsed;
    }

    function warningsOf(w) {
        var out = [];
        if (!w) return out;
        if (isTrue(attr(w, 'NoJoinPredicate'))) out.push('No join predicate');
        if (isTrue(attr(w, 'SpatialGuess'))) out.push('Spatial guess');
        if (isTrue(attr(w, 'UnmatchedIndexes'))) out.push('Unmatched indexes');
        if (isTrue(attr(w, 'FullUpdateForOnlineIndexBuild'))) out.push('Full update for online index build');
        kids(w).forEach(function (e) {
            switch (e.localName) {
                case 'SpillToTempDb':
                    out.push('Spill to tempdb, level ' + (attr(e, 'SpillLevel') || '?') + ', ' + (attr(e, 'SpilledThreadCount') || '?') + ' thread(s)');
                    break;
                case 'SortSpillDetails':
                case 'HashSpillDetails':
                    out.push((e.localName === 'SortSpillDetails' ? 'Sort' : 'Hash') + ' spill: wrote ' + fmtInt(num(e, 'WritesToTempDb')) +
                        ' pages to tempdb, granted ' + fmtKb(num(e, 'GrantedMemoryKb')) + ', used ' + fmtKb(num(e, 'UsedMemoryKb')));
                    break;
                case 'ColumnsWithNoStatistics':
                    out.push('Columns with no statistics: ' + cols(e).join(', '));
                    break;
                case 'ColumnsWithStaleStatistics':
                    out.push('Columns with stale statistics: ' + cols(e).join(', '));
                    break;
                case 'PlanAffectingConvert':
                    out.push('Type conversion may affect ' + (attr(e, 'ConvertIssue') || 'the plan') + ': ' + cleanExpr(attr(e, 'Expression')));
                    break;
                case 'MemoryGrantWarning':
                    out.push((attr(e, 'GrantWarningKind') || 'Memory grant warning') + ': requested ' + fmtKb(num(e, 'RequestedMemory')) +
                        ', granted ' + fmtKb(num(e, 'GrantedMemory')) + ', used ' + fmtKb(num(e, 'MaxUsedMemory')));
                    break;
                case 'Wait':
                    out.push('Waited ' + (attr(e, 'WaitTime') || '?') + ' s for ' + (attr(e, 'WaitType') || '?'));
                    break;
                default:
                    out.push(e.localName + [].map.call(e.attributes, function (a) { return ' ' + a.name + '=' + a.value; }).join(''));
            }
        });
        return out;
    }

    // ---------------------------------------------------------------- info boxes

    function seekText(spec) {
        var sp = kid(spec, 'SeekPredicates');
        if (!sp) return null;
        var ors = [];
        [].forEach.call(sp.querySelectorAll('SeekKeys, SeekPredicate'), function (h) {
            var ands = [];
            kids(h).forEach(function (r) {
                if (r.localName === 'IsNotNull') {
                    cols(r).forEach(function (c) { ands.push(c + ' IS NOT NULL'); });
                    return;
                }
                if (!/^(Prefix|StartRange|EndRange)$/.test(r.localName)) return;
                var c = cols(kid(r, 'RangeColumns'));
                var e = kids(kid(r, 'RangeExpressions'), 'ScalarOperator').map(function (o) {
                    return cleanExpr(attr(o, 'ScalarString') || '?');
                });
                var op = SCAN_OPS[attr(r, 'ScanType')] || '=';
                c.forEach(function (name, i) { ands.push(name + ' ' + op + ' ' + (e[i] === undefined ? '?' : e[i])); });
            });
            if (ands.length) ors.push(ands.join(' AND '));
        });
        return ors.length ? ors.join(' OR ') : null;
    }

    function pairs(a, b) {
        return a.map(function (x, i) { return b[i] === undefined ? x : x + ' = ' + b[i]; }).join(' AND ');
    }

    function infoLines(n, withStats) {
        var out = [];
        function add(k, v, cls) { if (v) out.push({ k: k, v: v, cls: cls }); }

        if (!n.isOp) {
            if (withStats && n.qp) {
                add('Est cost', fmtCost(n.totalCost));
                add('Elapsed', fmtMs(n.elapsed));
                add('CPU', fmtMs(n.cpu));
                if (n.dop > 1) add('DOP', String(n.dop));
                if (n.memGranted) add('Memory', fmtKb(n.memGranted) + (n.memUsed !== null ? ' (used ' + fmtKb(n.memUsed) + ')' : ''));
            }
            n.warnings.forEach(function (w) { add('!', w, 'w'); });
            return out;
        }

        var spec = n.spec;
        var isAgg = /Aggregate/.test(n.logical);
        var isJoin = /Join|Apply|Semi/.test(n.logical);
        if (spec) {
            add('Seek', seekText(spec));
            add(spec.localName === 'NestedLoops' ? 'Join' : 'Predicate', scalar(kid(spec, 'Predicate')));
            var build = cols(kid(spec, 'HashKeysBuild')), probe = cols(kid(spec, 'HashKeysProbe'));
            if (build.length || probe.length) {
                if (isAgg || !probe.length) add('Group by', build.join(', '));
                else add('Hash', pairs(build, probe));
            }
            add('Residual', scalar(kid(spec, 'ProbeResidual')) || scalar(kid(spec, 'Residual')));
            var outer = cols(kid(spec, 'OuterSideJoinColumns')), inner = cols(kid(spec, 'InnerSideJoinColumns'));
            if (outer.length) add('Merge', pairs(outer, inner));
            add('Outer refs', cols(kid(spec, 'OuterReferences')).join(', '));
            add('Group by', cols(kid(spec, 'GroupBy')).join(', '));
            add('Order by', kids(kid(spec, 'OrderBy'), 'OrderByColumn').map(function (o) {
                return cols(o).join('') + (isTrue(attr(o, 'Ascending')) ? '' : ' DESC');
            }).join(', '));
            add('Top', scalar(kid(spec, 'TopExpression')) || (spec.localName === 'TopSort' ? attr(spec, 'Rows') : null));
            var part = cols(kid(spec, 'PartitionColumns'));
            if (part.length) add('Partition', (attr(spec, 'PartitioningType') || '') + ' ' + part.join(', '));
            if (!isJoin && !/Scan|Seek|Lookup/.test(n.physical)) {
                var defs = [];
                kids(kid(spec, 'DefinedValues'), 'DefinedValue').forEach(function (d) {
                    var e = scalar(d);
                    if (e) defs.push(cols(d).join(', ') + ' = ' + e);
                });
                if (defs.length) add('Expr', defs.slice(0, 3).join('; ') + (defs.length > 3 ? ' (+' + (defs.length - 3) + ' more)' : ''));
            }
        }
        n.warnings.forEach(function (w) { add('!', w, 'w'); });

        if (withStats) {
            if (n.rt) {
                var ratio = Math.max(n.rt.rows, 1) / Math.max(n.estRowsAll, 1);
                add('Rows', fmtRows(n.rt.rows) + ' of ' + fmtRows(n.estRowsAll) + ' est', ratio >= 10 || ratio <= 0.1 ? 'off' : null);
                if (n.rt.rowsRead !== null && n.rt.rowsRead > n.rt.rows) add('Read', fmtRows(n.rt.rowsRead) + ' rows');
                if (n.rt.execs > 1) add('Execs', fmtInt(n.rt.execs));
                if (n.rt.elapsed) {
                    add('Time', fmtMs(n.rt.elapsed) + (n.self !== null && n.self !== n.rt.elapsed ? ' (self ' + fmtMs(n.self) + ')' : ''));
                }
                if (n.rt.logical) add('Reads', fmtInt(n.rt.logical) + ' logical');
            } else {
                add('Est rows', fmtRows(n.estRowsAll));
                var estRead = num(n.xml, 'EstimatedRowsRead');
                if (estRead !== null && estRead > n.estRows) add('Est read', fmtRows(estRead));
            }
        }
        return out;
    }

    function applyInfo() {
        if (!plan) return;
        var mode = settings.info;
        plan.nodes.forEach(function (n) {
            var old = n.el.querySelector(':scope > .pv-info');
            if (old) old.remove();
            if (mode === 'off') return;
            var lines = infoLines(n, mode === 'all');
            if (!lines.length) return;
            var box = document.createElement('div');
            box.className = 'pv-info';
            lines.forEach(function (l) {
                var row = document.createElement('div');
                var k = document.createElement('span');
                k.className = l.cls === 'w' ? 'w' : 'k';
                k.textContent = l.k + (l.k === '!' ? ' ' : ': ');
                var v = document.createElement('span');
                if (l.cls) v.className = l.cls;
                v.textContent = trunc(l.v, 170);
                row.appendChild(k);
                row.appendChild(v);
                box.appendChild(row);
            });
            n.el.insertBefore(box, n.el.querySelector(':scope > .qp-tt'));
        });
        redrawLines();
    }

    // ---------------------------------------------------------------- coloring

    function colorMode() {
        if (settings.color === 'time' && plan && !plan.hasTime) return 'cost';
        return settings.color;
    }

    function metric(n, mode) {
        if (!n.isOp) return 0;
        if (mode === 'time') return n.self !== null && n.stmt.timeRef > 0 ? Math.min(1, n.self / n.stmt.timeRef) : 0;
        return n.stmt.totalCost > 0 ? Math.min(1, n.cost / n.stmt.totalCost) : 0;
    }

    function heat(t) {
        if (t < 0.005) return '';
        var u = Math.pow(Math.min(1, t / 0.5), 0.6);
        return 'hsl(' + Math.round(60 - 60 * u) + ', 100%, ' + Math.round(94 - 32 * u) + '%)';
    }

    function applyColors() {
        var timeOption = $('color-mode').querySelector('option[value="time"]');
        timeOption.disabled = !!plan && !plan.hasTime;
        timeOption.textContent = timeOption.disabled ? 'actual time (not in this plan)' : 'actual time';
        var mode = colorMode();
        $('color-mode').value = mode;
        $('legend').classList.toggle('off', mode === 'off' || !plan);
        if (!plan) return;
        var hottest = new Map();
        plan.nodes.forEach(function (n) {
            n.el.removeAttribute('data-pv-hot');
            n.el.style.backgroundColor = '';
            if (mode === 'off') { n.el.removeAttribute('data-pv-colored'); return; }
            n.el.setAttribute('data-pv-colored', '');
            var t = metric(n, mode);
            n.el.style.backgroundColor = heat(t);
            var best = hottest.get(n.stmt);
            if (n.isOp && t >= 0.05 && (!best || t > best.t)) hottest.set(n.stmt, { n: n, t: t });
        });
        hottest.forEach(function (h) { h.n.el.setAttribute('data-pv-hot', ''); });
    }

    // ---------------------------------------------------------------- lines

    function redrawLines() {
        var root = planEl.querySelector('.qp-root');
        if (!root || !plan) return;
        [].forEach.call(root.querySelectorAll(':scope > svg'), function (s) { s.remove(); });
        // the library measures node positions on screen, so it has to draw at 100%
        var t = canvas.style.transform;
        canvas.style.transform = 'none';
        try { QP.drawLines(planEl); } finally { canvas.style.transform = t; }
        // one arrow per child, in document order of the parents
        var targets = [];
        plan.nodes.forEach(function (n) { n.children.forEach(function (c) { targets.push(c); }); });
        var lines = root.querySelectorAll('polyline');
        if (!plan.partial && lines.length === targets.length) {
            for (var i = 0; i < lines.length; i++) plan.lineOf.set(lines[i], targets[i]);
        }
    }

    // ---------------------------------------------------------------- zoom and pan

    function planSize() {
        var root = planEl.querySelector('.qp-root');
        return root ? { w: root.offsetWidth, h: root.offsetHeight } : { w: 0, h: 0 };
    }

    function applyView() {
        canvas.style.transform = 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.scale + ')';
        $('zoom-level').textContent = Math.round(view.scale * 100) + '%';
    }

    function clampView() {
        var size = planSize(), keep = 60;
        var vw = viewport.clientWidth, vh = viewport.clientHeight;
        view.x = Math.min(vw - keep, Math.max(keep - size.w * view.scale, view.x));
        view.y = Math.min(vh - keep, Math.max(keep - size.h * view.scale, view.y));
    }

    function zoomAt(cx, cy, factor) {
        var s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
        var k = s / view.scale;
        view.x = cx - (cx - view.x) * k;
        view.y = cy - (cy - view.y) * k;
        view.scale = s;
        clampView();
        applyView();
    }

    function zoomCenter(factor) {
        zoomAt(viewport.clientWidth / 2, viewport.clientHeight / 2, factor);
    }

    function fit(minScale) {
        var size = planSize(), pad = 10;
        if (!size.w) return;
        var s = Math.min((viewport.clientWidth - 2 * pad) / size.w, (viewport.clientHeight - 2 * pad) / size.h, 1);
        view.scale = Math.max(minScale || MIN_SCALE, s);
        view.x = pad;
        view.y = pad;
        applyView();
    }

    function focusNode(n) {
        [].forEach.call(planEl.querySelectorAll('[data-pv-focus]'), function (e) { e.removeAttribute('data-pv-focus'); });
        if (!n) return;
        n.el.setAttribute('data-pv-focus', '');
        var r = n.el.getBoundingClientRect(), c = canvas.getBoundingClientRect();
        var nx = (r.left - c.left + r.width / 2) / view.scale;
        var ny = (r.top - c.top + r.height / 2) / view.scale;
        if (view.scale < 0.7) view.scale = 1;
        view.x = viewport.clientWidth / 2 - nx * view.scale;
        view.y = viewport.clientHeight / 2 - ny * view.scale;
        clampView();
        applyView();
    }

    var drag = null;

    viewport.addEventListener('wheel', function (e) {
        if (!plan) return;
        e.preventDefault();
        hideTooltip(false);
        var unit = e.deltaMode === 1 ? 16 : 1;
        if (e.ctrlKey || e.metaKey) {
            var r = viewport.getBoundingClientRect();
            var d = Math.max(-30, Math.min(30, e.deltaY * unit));
            zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-d * 0.008));
        } else {
            view.x -= e.deltaX * unit;
            view.y -= e.deltaY * unit;
            clampView();
            applyView();
        }
    }, { passive: false });

    viewport.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 || !plan || e.target.closest('#empty, #message')) return;
        drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    });

    window.addEventListener('pointermove', function (e) {
        if (!drag) return;
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.moved) {
            if (Math.abs(dx) + Math.abs(dy) < 5) return;
            drag.moved = true;
            viewport.classList.add('panning');
            hideTooltip(false);
        }
        view.x = drag.vx + dx;
        view.y = drag.vy + dy;
        clampView();
        applyView();
    });

    window.addEventListener('pointerup', function (e) {
        if (!drag) return;
        var d = drag;
        drag = null;
        viewport.classList.remove('panning');
        if (d.moved) return;
        var hit = document.elementFromPoint(e.clientX, e.clientY);
        var target = hit && hoverTarget(hit);
        hideTooltip(true);
        if (target) showTooltip(target, e.clientX, e.clientY, true);
    });

    window.addEventListener('pointercancel', function () { drag = null; viewport.classList.remove('panning'); });
    window.addEventListener('resize', function () { if (plan) { clampView(); applyView(); } });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { hideTooltip(true); return; }
        if (!plan || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.target.closest && e.target.closest('input, select, textarea, dialog')) return;
        var step = 80;
        switch (e.key) {
            case '+': case '=': zoomCenter(1.25); break;
            case '-': case '_': zoomCenter(0.8); break;
            case '0': zoomCenter(1 / view.scale); break;
            case 'f': case 'F': fit(); break;
            case 'ArrowLeft': view.x += step; clampView(); applyView(); break;
            case 'ArrowRight': view.x -= step; clampView(); applyView(); break;
            case 'ArrowUp': view.y += step; clampView(); applyView(); break;
            case 'ArrowDown': view.y -= step; clampView(); applyView(); break;
            default: return;
        }
        e.preventDefault();
    });

    $('zoom-in').addEventListener('click', function () { zoomCenter(1.25); });
    $('zoom-out').addEventListener('click', function () { zoomCenter(0.8); });
    $('zoom-100').addEventListener('click', function () { zoomCenter(1 / view.scale); });
    $('zoom-fit').addEventListener('click', function () { fit(); });

    // ---------------------------------------------------------------- tooltips

    var hoverEl = null, hoverTimer = null, pinned = false, mouseX = 0, mouseY = 0;

    function hoverTarget(el) {
        if (!el.closest || !planEl.contains(el)) return null;
        return el.closest('.qp-node') || (el.localName === 'polyline' ? el : null);
    }

    function ttRow(table, label, value) {
        if (value === '' || value === null || value === undefined) return;
        var tr = document.createElement('tr'), th = document.createElement('th'), td = document.createElement('td');
        th.textContent = label;
        td.textContent = value;
        tr.appendChild(th);
        tr.appendChild(td);
        table.appendChild(tr);
    }

    function tooltipContent(target) {
        var n, box, table;
        if (target.localName === 'polyline') {
            n = plan.lineOf.get(target);
            if (!n || !n.isOp) return null;
            box = document.createElement('div');
            box.className = 'qp-tt';
            table = document.createElement('table');
            if (n.rt) {
                ttRow(table, 'Actual Number of Rows', fmtRows(n.rt.rows));
                if (n.rt.rowsRead !== null) ttRow(table, 'Number of Rows Read', fmtRows(n.rt.rowsRead));
            }
            ttRow(table, 'Estimated Number of Rows', fmtRows(n.estRows));
            if (n.estExecs > 1) ttRow(table, 'Estimated Rows, All Executions', fmtRows(n.estRowsAll));
            var size = num(n.xml, 'AvgRowSize');
            if (size !== null) {
                ttRow(table, 'Estimated Row Size', fmtInt(size) + ' B');
                ttRow(table, 'Estimated Data Size', fmtKb(size * n.estRowsAll / 1024));
            }
            box.appendChild(table);
            return box;
        }
        n = plan.byEl.get(target);
        var src = target.querySelector(':scope > .qp-tt');
        if (!src) return null;
        box = src.cloneNode(true);
        table = box.querySelector('table');
        if (n && n.isOp && table) {
            var body = table.tBodies[0] || table;
            if (n.estExecs > 1) ttRow(body, 'Estimated Rows, All Executions', fmtRows(n.estRowsAll));
            if (n.rt) {
                ttRow(body, 'Actual Elapsed Time', fmtMs(n.rt.elapsed));
                if (n.self !== null) ttRow(body, 'Operator Self Time (approx.)', fmtMs(n.self));
                ttRow(body, 'Actual CPU Time', fmtMs(n.rt.cpu));
                if (n.rt.logical !== null) ttRow(body, 'Actual Logical Reads', fmtInt(n.rt.logical));
                if (n.rt.physical !== null) ttRow(body, 'Actual Physical Reads', fmtInt(n.rt.physical));
            }
        }
        return box;
    }

    function showTooltip(target, x, y, pin) {
        var content = plan && tooltipContent(target);
        if (!content) return;
        tooltip.textContent = '';
        tooltip.appendChild(content);
        tooltip.classList.toggle('pinned', !!pin);
        tooltip.hidden = false;
        pinned = !!pin;
        var w = tooltip.offsetWidth, h = tooltip.offsetHeight, gap = 14;
        var left = x + gap, top = y + gap;
        if (left + w > window.innerWidth - 6) left = Math.max(6, x - gap - w);
        if (top + h > window.innerHeight - 6) top = Math.max(6, window.innerHeight - 6 - h);
        tooltip.style.left = left + 'px';
        tooltip.style.top = top + 'px';
    }

    function hideTooltip(force) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
        hoverEl = null;
        if (pinned && !force) return;
        pinned = false;
        tooltip.hidden = true;
        tooltip.textContent = '';
    }

    viewport.addEventListener('mousemove', function (e) { mouseX = e.clientX; mouseY = e.clientY; });

    canvas.addEventListener('mouseover', function (e) {
        if (pinned || drag) return;
        var t = hoverTarget(e.target);
        if (t === hoverEl) return;
        hideTooltip(false);
        hoverEl = t;
        if (t) hoverTimer = setTimeout(function () { showTooltip(t, mouseX, mouseY, false); }, TOOLTIP_DELAY);
    });

    canvas.addEventListener('mouseout', function (e) {
        if (pinned || !hoverEl) return;
        if (e.relatedTarget && hoverEl.contains(e.relatedTarget)) return;
        hideTooltip(false);
    });

    // ---------------------------------------------------------------- statistics panel

    function el(tag, text, cls) {
        var e = document.createElement(tag);
        if (text !== undefined && text !== null) e.textContent = text;
        if (cls) e.className = cls;
        return e;
    }

    function renderTable(host, columns, rows, sortKey, sortDir) {
        var table = el('table'), thead = el('thead'), tbody = el('tbody'), hr = el('tr');
        var state = { key: sortKey, dir: sortDir || -1 };

        function body() {
            tbody.textContent = '';
            var sorted = rows.slice();
            if (state.key) {
                sorted.sort(function (a, b) {
                    var x = a[state.key], y = b[state.key];
                    if (x === null || x === undefined) return 1;
                    if (y === null || y === undefined) return -1;
                    return (x < y ? -1 : x > y ? 1 : 0) * state.dir;
                });
            }
            sorted.forEach(function (r) {
                var tr = el('tr');
                columns.forEach(function (c) {
                    var v = r[c.key];
                    var td = el('td', c.fmt ? c.fmt(v, r) : (v === null || v === undefined ? '' : String(v)), c.cls || (c.num ? 'num' : ''));
                    if (c.bar && v > 0) {
                        var bar = el('span', null, 'bar');
                        bar.style.width = Math.max(1, Math.round(Math.min(1, v) * 60)) + 'px';
                        td.appendChild(bar);
                    }
                    if (c.warn && v) td.classList.add('warn-text');
                    tr.appendChild(td);
                });
                if (r._node) {
                    tr.className = 'clickable';
                    tr.title = 'Click to show this operator in the plan';
                    tr.addEventListener('click', function () { focusNode(r._node); });
                }
                tbody.appendChild(tr);
            });
            [].forEach.call(hr.children, function (th, i) {
                th.classList.toggle('sorted-asc', columns[i].key === state.key && state.dir === 1);
                th.classList.toggle('sorted-desc', columns[i].key === state.key && state.dir === -1);
            });
        }

        columns.forEach(function (c) {
            var th = el('th', c.label, 'sortable' + (c.num ? ' num' : ''));
            th.addEventListener('click', function () {
                if (state.key === c.key) state.dir = -state.dir;
                else { state.key = c.key; state.dir = c.num ? -1 : 1; }
                body();
            });
            hr.appendChild(th);
        });
        thead.appendChild(hr);
        table.appendChild(thead);
        table.appendChild(tbody);
        body();
        host.appendChild(table);
    }

    function sum(list, f) {
        var total = null;
        list.forEach(function (x) { var v = f(x); if (v !== null && v !== undefined) total = (total || 0) + v; });
        return total;
    }

    function opRow(n) {
        return {
            _node: n,
            op: n.label,
            object: n.objects.length ? objectName(n.objects[0]) + (attr(n.objects[0], 'Index') ? '.' + strip(attr(n.objects[0], 'Index')) : '') : '',
            stmt: n.stmt.index,
            cost: n.cost,
            pct: plan.totalCost > 0 ? n.cost / plan.totalCost : 0,
            est: n.estRowsAll,
            rows: n.rt ? n.rt.rows : null,
            read: n.rt ? n.rt.rowsRead : null,
            execs: n.rt ? n.rt.execs : null,
            self: n.self,
            logical: n.rt ? n.rt.logical : null,
            warn: n.warnings.length || null
        };
    }

    function group(rows, keyOf, init) {
        var map = new Map();
        rows.forEach(function (r) {
            var k = keyOf(r);
            var g = map.get(k);
            if (!g) { g = init(r); g.count = 0; g.cost = 0; g.rows = null; g.read = null; g.self = null; g.logical = null; map.set(k, g); }
            g.count++;
            g.cost += r.cost;
            ['rows', 'read', 'self', 'logical'].forEach(function (f) {
                if (r[f] !== null && r[f] !== undefined) g[f] = (g[f] || 0) + r[f];
            });
        });
        var out = [];
        map.forEach(function (g) { g.pct = plan.totalCost > 0 ? g.cost / plan.totalCost : 0; out.push(g); });
        return out;
    }

    var COL = {
        cost: { key: 'cost', label: 'Est. cost', num: true, fmt: fmtCost },
        pct: { key: 'pct', label: 'Cost %', num: true, fmt: fmtPct, bar: true },
        rows: { key: 'rows', label: 'Actual rows', num: true, fmt: fmtRows },
        read: { key: 'read', label: 'Rows read', num: true, fmt: fmtRows },
        self: { key: 'self', label: 'Self time', num: true, fmt: fmtMs },
        logical: { key: 'logical', label: 'Logical reads', num: true, fmt: fmtInt },
        count: { key: 'count', label: 'Count', num: true, fmt: fmtInt }
    };

    var TABS = [
        { id: 'summary', label: function () { return 'Summary'; }, render: renderSummary },
        { id: 'operators', label: function () { return 'Operators (' + plan.ops.length + ')'; }, render: function (host) {
            renderTable(host, [
                { key: 'op', label: 'Operator' }, { key: 'object', label: 'Object' }, { key: 'stmt', label: 'Stmt', num: true },
                COL.cost, COL.pct, { key: 'est', label: 'Est. rows', num: true, fmt: fmtRows }, COL.rows, COL.read,
                { key: 'execs', label: 'Execs', num: true, fmt: fmtInt }, COL.self, COL.logical,
                { key: 'warn', label: 'Warnings', num: true, warn: true }
            ], plan.ops.map(opRow), 'cost', -1);
        } },
        { id: 'types', label: function () { return 'By operator type'; }, render: function (host) {
            var rows = group(plan.ops.map(opRow), function (r) { return r.op; }, function (r) { return { op: r.op }; });
            renderTable(host, [{ key: 'op', label: 'Operator' }, COL.count, COL.cost, COL.pct, COL.rows, COL.self, COL.logical], rows, 'cost', -1);
        } },
        { id: 'objects', label: function () { return 'Tables and indexes'; }, render: function (host) {
            var flat = [];
            plan.ops.forEach(function (n) {
                var base = opRow(n);
                n.objects.forEach(function (o) {
                    flat.push(Object.assign({}, base, {
                        table: objectName(o), index: strip(attr(o, 'Index') || '') || '(heap)', kind: attr(o, 'IndexKind') || ''
                    }));
                });
            });
            var rows = group(flat, function (r) { return r.table + '|' + r.index; }, function (r) {
                return { table: r.table, index: r.index, kind: r.kind, access: new Set() };
            });
            flat.forEach(function (r) {
                rows.forEach(function (g) { if (g.table === r.table && g.index === r.index) g.access.add(r.op.replace(/ \(.*\)$/, '')); });
            });
            rows.forEach(function (g) { g.accessText = Array.from(g.access).join(', '); });
            if (!rows.length) { host.appendChild(el('p', 'No table or index access in this plan.', 'note')); return; }
            renderTable(host, [
                { key: 'table', label: 'Table' }, { key: 'index', label: 'Index' }, { key: 'kind', label: 'Kind' },
                { key: 'accessText', label: 'Used by' }, COL.count, COL.cost, COL.pct, COL.rows, COL.read, COL.logical
            ], rows, 'cost', -1);
        } },
        { id: 'warnings', label: function () { return 'Warnings (' + warningRows().length + ')'; }, render: function (host) {
            var rows = warningRows();
            if (!rows.length) { host.appendChild(el('p', 'No warnings in this plan.', 'note')); return; }
            renderTable(host, [
                { key: 'stmt', label: 'Stmt', num: true }, { key: 'op', label: 'Operator' },
                { key: 'text', label: 'Warning', cls: 'wrap warn-text' }
            ], rows, 'stmt', 1);
        } },
        { id: 'missing', label: function () { return 'Missing indexes (' + missingRows().length + ')'; }, render: function (host) {
            var rows = missingRows();
            if (!rows.length) { host.appendChild(el('p', 'The optimizer did not suggest any index.', 'note')); return; }
            host.appendChild(el('p', 'Suggestions recorded by the optimizer in the plan. Review them before creating anything.', 'note'));
            renderTable(host, [
                { key: 'stmt', label: 'Stmt', num: true },
                { key: 'impact', label: 'Impact', num: true, fmt: function (v) { return v === null ? '' : v.toFixed(1) + '%'; } },
                { key: 'sql', label: 'Suggested index', cls: 'wrap' }
            ], rows, 'impact', -1);
        } },
        { id: 'statements', label: function () { return 'Statements (' + plan.statements.length + ')'; }, render: function (host) {
            var rows = plan.statements.map(function (s) {
                return {
                    _node: s, stmt: s.index, type: s.type, cost: s.totalCost,
                    pct: plan.totalCost > 0 ? s.totalCost / plan.totalCost : 0,
                    elapsed: s.elapsed, cpu: s.cpu, dop: s.dop, mem: s.memGranted, ops: s.ops.length,
                    text: trunc(s.text.replace(/\s+/g, ' '), 400)
                };
            });
            renderTable(host, [
                { key: 'stmt', label: '#', num: true }, { key: 'type', label: 'Type' }, COL.cost, COL.pct,
                { key: 'elapsed', label: 'Elapsed', num: true, fmt: fmtMs }, { key: 'cpu', label: 'CPU', num: true, fmt: fmtMs },
                { key: 'dop', label: 'DOP', num: true }, { key: 'mem', label: 'Memory grant', num: true, fmt: fmtKb },
                { key: 'ops', label: 'Operators', num: true }, { key: 'text', label: 'Text', cls: 'wrap' }
            ], rows, 'stmt', 1);
        } },
        { id: 'waits', label: function () { return 'Waits (' + waitRows().length + ')'; }, render: function (host) {
            var rows = waitRows();
            if (!rows.length) { host.appendChild(el('p', 'No wait statistics in this plan (they are only recorded in actual plans).', 'note')); return; }
            renderTable(host, [
                { key: 'type', label: 'Wait type' }, { key: 'ms', label: 'Wait time', num: true, fmt: fmtMs },
                { key: 'count', label: 'Count', num: true, fmt: fmtInt }
            ], rows, 'ms', -1);
        } }
    ];

    function warningRows() {
        var rows = [];
        plan.nodes.forEach(function (n) {
            n.warnings.forEach(function (w) { rows.push({ _node: n, stmt: n.stmt.index, op: n.label, text: w }); });
        });
        return rows;
    }

    function missingRows() {
        var rows = [];
        plan.statements.forEach(function (s) {
            s.missing.forEach(function (m) { rows.push({ _node: s, stmt: s.index, impact: m.impact, sql: m.sql }); });
        });
        return rows;
    }

    function waitRows() {
        var map = new Map();
        plan.statements.forEach(function (s) {
            kids(kid(s.qp, 'WaitStats'), 'Wait').forEach(function (w) {
                var type = attr(w, 'WaitType');
                var g = map.get(type) || { type: type, ms: 0, count: 0 };
                g.ms += num(w, 'WaitTimeMs') || 0;
                g.count += num(w, 'WaitCount') || 0;
                map.set(type, g);
            });
        });
        return Array.from(map.values());
    }

    function best(list, f) {
        var top = null, topV = 0;
        list.forEach(function (x) { var v = f(x); if (v !== null && v > topV) { top = x; topV = v; } });
        return top;
    }

    function renderSummary(host) {
        var grid = el('div', null, 'summary-grid');
        var s = plan.statements, ops = plan.ops;

        function kv(title, rows) {
            var table = el('table'), head = el('tr'), th = el('th', title);
            th.colSpan = 2;
            head.appendChild(th);
            table.appendChild(head);
            rows.forEach(function (r) {
                if (r[1] === '' || r[1] === null || r[1] === undefined) return;
                var tr = el('tr');
                tr.appendChild(el('td', r[0]));
                tr.appendChild(el('td', r[1], r[3] || ''));
                if (r[2]) {
                    tr.className = 'clickable';
                    tr.title = 'Click to show this operator in the plan';
                    tr.addEventListener('click', function () { focusNode(r[2]); });
                }
                table.appendChild(tr);
            });
            grid.appendChild(table);
        }

        var build = attr(plan.doc.documentElement, 'Build') || '';
        var major = parseInt(build, 10);
        var distinct = function (name) {
            var set = new Set();
            s.forEach(function (st) { var v = attr(st.xml, name); if (v) set.add(v); });
            return Array.from(set).join(', ');
        };
        kv('Plan', [
            ['Type', plan.hasRuntime ? 'Actual plan (with runtime statistics)' : 'Estimated plan (no runtime statistics)'],
            ['Produced by', build ? 'SQL Server ' + (VERSIONS[major] ? VERSIONS[major] + ' ' : '') + '(build ' + build + ')' : ''],
            ['Statements', fmtInt(s.length)],
            ['Operators', fmtInt(ops.length)],
            ['Estimated total cost', fmtCost(plan.totalCost)],
            ['Cardinality estimator', distinct('CardinalityEstimationModelVersion')],
            ['Optimization level', distinct('StatementOptmLevel')],
            ['Early abort reason', distinct('StatementOptmEarlyAbortReason')]
        ]);

        var granted = best(s, function (x) { return x.memGranted; });
        kv('Resources', [
            ['Elapsed time', fmtMs(sum(s, function (x) { return x.elapsed; }))],
            ['CPU time', fmtMs(sum(s, function (x) { return x.cpu; }))],
            ['Compile time', fmtMs(sum(s, function (x) { return x.compileMs; }))],
            ['Max degree of parallelism', fmtInt(Math.max.apply(null, s.map(function (x) { return x.dop || 0; }).concat(0))) || ''],
            ['Largest memory grant', granted ? fmtKb(granted.memGranted) + (granted.memUsed !== null ? ', used ' + fmtKb(granted.memUsed) : '') : ''],
            ['Logical reads', fmtInt(sum(ops, function (o) { return o.rt ? o.rt.logical : null; }))],
            ['Physical reads', fmtInt(sum(ops, function (o) { return o.rt ? o.rt.physical : null; }))],
            ['Rows read from tables', fmtInt(sum(ops, function (o) { return o.rt && o.objects.length ? (o.rt.rowsRead !== null ? o.rt.rowsRead : o.rt.rows) : null; }))]
        ]);

        var byCost = best(ops, function (o) { return o.cost; });
        var byTime = best(ops, function (o) { return o.self; });
        var byReads = best(ops, function (o) { return o.rt ? o.rt.logical : null; });
        var byMiss = best(ops, function (o) {
            if (!o.rt) return null;
            var a = Math.max(o.rt.rows, 1), e = Math.max(o.estRowsAll, 1);
            var r = Math.max(a / e, e / a);
            return r >= 10 ? r : null;
        });
        var nWarn = warningRows().length, nMissing = missingRows().length;
        kv('Worth a look', [
            ['Most expensive operator (estimated)', byCost ? byCost.label + ' - ' + fmtPct(plan.totalCost > 0 ? byCost.cost / plan.totalCost : 0) + ' of the total cost' : '', byCost],
            ['Slowest operator (self time)', byTime ? byTime.label + ' - ' + fmtMs(byTime.self) : '', byTime],
            ['Most logical reads', byReads ? byReads.label + ' - ' + fmtInt(byReads.rt.logical) : '', byReads],
            ['Largest row estimate miss', byMiss ? byMiss.label + ' - ' + fmtRows(byMiss.rt.rows) + ' actual vs ' + fmtRows(byMiss.estRowsAll) + ' estimated' : '', byMiss],
            ['Warnings', nWarn ? String(nWarn) + ' (see the Warnings tab)' : 'none', null, nWarn ? 'warn-text' : ''],
            ['Missing index suggestions', nMissing ? String(nMissing) + ' (see the Missing indexes tab)' : 'none']
        ]);
        host.appendChild(grid);
        if (plan.partial) {
            host.appendChild(el('p', 'Note: some operators could not be matched to the plan XML, the numbers here may be incomplete.', 'note'));
        }
    }

    function renderStats() {
        var tabs = $('stats-tabs'), body = $('stats-body');
        tabs.textContent = '';
        body.textContent = '';
        if (!plan) {
            body.appendChild(el('p', 'Statistics about the operators, tables and indexes used by the plan are shown here.', 'note'));
            return;
        }
        if (!TABS.some(function (t) { return t.id === statsTab; })) statsTab = 'summary';
        TABS.forEach(function (t) {
            var b = el('button', t.label(), t.id === statsTab ? 'active' : '');
            b.type = 'button';
            b.addEventListener('click', function () { statsTab = t.id; renderStats(); });
            tabs.appendChild(b);
            if (t.id === statsTab) t.render(body);
        });
        body.scrollTop = 0;
    }

    // ---------------------------------------------------------------- loading plans

    function showMessage(text) {
        $('message').textContent = text;
        $('message').hidden = !text;
    }

    function decode(buffer) {
        var b = new Uint8Array(buffer);
        var enc = 'utf-8';
        if (b[0] === 0xFF && b[1] === 0xFE) enc = 'utf-16le';
        else if (b[0] === 0xFE && b[1] === 0xFF) enc = 'utf-16be';
        else if (b.length > 3 && b[0] === 0x3C && b[1] === 0) enc = 'utf-16le';
        else if (b.length > 3 && b[0] === 0 && b[1] === 0x3C) enc = 'utf-16be';
        return new TextDecoder(enc).decode(buffer);
    }

    function xsltReady() {
        return typeof window.xsltPolyfillReady === 'function' ? window.xsltPolyfillReady() : Promise.resolve();
    }

    function loadXml(text, name, note) {
        hideTooltip(true);
        showMessage('');
        var start = text.indexOf('<ShowPlanXML');
        if (start < 0) {
            showMessage('This does not look like a SQL Server execution plan: no <ShowPlanXML> element was found.');
            return Promise.resolve(false);
        }
        var end = text.lastIndexOf('</ShowPlanXML>');
        text = text.slice(start, end < 0 ? text.length : end + '</ShowPlanXML>'.length);
        var doc = new DOMParser().parseFromString(text, 'text/xml');
        var err = doc.getElementsByTagName('parsererror')[0];
        if (err) {
            showMessage('The plan XML could not be parsed:\n' + err.textContent.trim().slice(0, 400));
            return Promise.resolve(false);
        }
        return xsltReady().then(function () {
            plan = null;
            canvas.style.transform = 'none';
            planEl.textContent = '';
            QP.showPlan(planEl, text, { jsTooltips: false });
            var root = planEl.querySelector('.qp-root');
            if (!root || !root.querySelector('.qp-node')) throw new Error('the plan contains no statements with a query plan');
            plan = buildModel(planEl.xml || doc, root, name);
            $('empty').hidden = true;
            setPlanName(name, note);
            applyColors();
            applyInfo();
            renderStats();
            fit(0.45);
            return true;
        }).catch(function (e) {
            plan = null;
            planEl.textContent = '';
            $('empty').hidden = false;
            renderStats();
            showMessage('The plan could not be rendered: ' + (e && e.message ? e.message : e));
            return false;
        });
    }

    function setPlanName(name, note) {
        var host = $('plan-name');
        host.textContent = '';
        host.title = '';
        if (!name) return;
        host.appendChild(el('b', name));
        if (note && note.description) {
            host.appendChild(document.createTextNode(' - ' + note.description + ' '));
            host.title = note.description;
        }
        if (note && note.sql) {
            var a = el('a', '[query]');
            a.href = 'examples/' + note.sql;
            a.target = '_blank';
            a.rel = 'noopener';
            host.appendChild(a);
        }
    }

    function loadFile(file) {
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () { loadXml(decode(reader.result), file.name); clearExample(); };
        reader.onerror = function () { showMessage('The file could not be read.'); };
        reader.readAsArrayBuffer(file);
    }

    function clearExample() {
        $('examples').value = '';
        if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    }

    function loadExample(file) {
        var ex = examples.filter(function (e) { return e.file === file; })[0];
        if (!ex) return Promise.resolve(false);
        $('examples').value = file;
        return fetch('examples/' + encodeURIComponent(file)).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
        }).then(function (text) {
            history.replaceState(null, '', '#example=' + encodeURIComponent(file));
            return loadXml(text, ex.title, ex);
        }).catch(function (e) {
            showMessage('The example could not be loaded: ' + e.message);
            return false;
        });
    }

    function initExamples() {
        var select = $('examples');
        var index = location.protocol === 'file:' ? Promise.reject(new Error('file')) : fetch('examples/index.json');
        return index.then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        }).then(function (list) {
            examples = list;
            select.textContent = '';
            select.appendChild(new Option('(choose an example)', ''));
            list.forEach(function (e) { select.appendChild(new Option(e.title + (e.kind === 'estimated' ? ' [estimated]' : ''), e.file)); });
        }).catch(function () {
            select.textContent = '';
            select.appendChild(new Option('(not available from file://)', ''));
            select.disabled = true;
            select.title = 'The bundled examples are fetched from the examples folder, which needs the page to be served over http.';
        });
    }

    $('examples').addEventListener('change', function () { if (this.value) loadExample(this.value); });
    $('btn-open').addEventListener('click', function () { $('file-input').click(); });
    $('file-input').addEventListener('change', function () { loadFile(this.files[0]); this.value = ''; });

    $('btn-paste').addEventListener('click', function () {
        $('paste-text').value = '';
        $('paste-dialog').showModal();
        $('paste-text').focus();
    });
    $('paste-load').addEventListener('click', function () {
        var text = $('paste-text').value;
        $('paste-dialog').close();
        if (text.trim()) { loadXml(text, 'Pasted plan'); clearExample(); }
    });

    document.addEventListener('paste', function (e) {
        if (e.target.closest && e.target.closest('input, textarea')) return;
        var text = e.clipboardData ? e.clipboardData.getData('text') : '';
        if (text.indexOf('<ShowPlanXML') >= 0) {
            e.preventDefault();
            loadXml(text, 'Pasted plan');
            clearExample();
        }
    });

    var dragDepth = 0;
    window.addEventListener('dragenter', function (e) { e.preventDefault(); dragDepth++; viewport.classList.add('dragover'); });
    window.addEventListener('dragleave', function () { if (--dragDepth <= 0) { dragDepth = 0; viewport.classList.remove('dragover'); } });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) {
        e.preventDefault();
        dragDepth = 0;
        viewport.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files.length) loadFile(e.dataTransfer.files[0]);
    });

    // ---------------------------------------------------------------- options

    $('color-mode').value = settings.color;
    $('info-mode').value = settings.info;
    $('stats-toggle').checked = settings.stats;
    document.body.classList.toggle('stats-hidden', !settings.stats);
    statsEl.style.height = settings.statsHeight + 'px';

    $('color-mode').addEventListener('change', function () {
        settings.color = this.value;
        saveSettings();
        applyColors();
    });

    $('info-mode').addEventListener('change', function () {
        settings.info = this.value;
        saveSettings();
        hideTooltip(true);
        applyInfo();
        if (plan) { clampView(); applyView(); }
    });

    $('stats-toggle').addEventListener('change', function () {
        settings.stats = this.checked;
        saveSettings();
        document.body.classList.toggle('stats-hidden', !settings.stats);
        if (plan) { clampView(); applyView(); }
    });

    (function () {
        var start = null;
        $('splitter').addEventListener('pointerdown', function (e) {
            start = { y: e.clientY, h: statsEl.offsetHeight };
            this.setPointerCapture(e.pointerId);
            e.preventDefault();
        });
        $('splitter').addEventListener('pointermove', function (e) {
            if (!start) return;
            var max = $('main').clientHeight - 120;
            settings.statsHeight = Math.round(Math.max(60, Math.min(max, start.h + start.y - e.clientY)));
            statsEl.style.height = settings.statsHeight + 'px';
        });
        $('splitter').addEventListener('pointerup', function () { start = null; saveSettings(); });
    })();

    // ---------------------------------------------------------------- start

    function loadFromHash() {
        var m = /(?:^#|&)example=([^&]+)/.exec(location.hash);
        if (m) loadExample(decodeURIComponent(m[1]));
    }

    applyColors();
    renderStats();
    initExamples().then(loadFromHash);
    window.addEventListener('hashchange', loadFromHash);

    // small surface for the console and for automated screenshots
    window.planViewer = {
        loadXml: loadXml,
        loadExample: loadExample,
        fit: fit,
        zoomAt: zoomAt,
        focus: function (i) { if (plan && plan.ops[i]) focusNode(plan.ops[i]); },
        set: function (key, value) {
            var control = { color: 'color-mode', info: 'info-mode' }[key];
            if (!control) return;
            $(control).value = value;
            $(control).dispatchEvent(new Event('change'));
        },
        tab: function (id) { statsTab = id; renderStats(); },
        view: view,
        apply: function () { clampView(); applyView(); },
        get plan() { return plan; }
    };
})();
