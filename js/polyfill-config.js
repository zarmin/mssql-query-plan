// Read by vendor/xslt-polyfill before it installs itself.
// Use the browser's native XSLT when it still has one, otherwise the bundled WebAssembly build of libxslt.
window.xsltUsePolyfillOnlyIfNeeded = true;
window.xsltDontAutoloadXmlDocs = true;
window.xsltPolyfillQuiet = true;
