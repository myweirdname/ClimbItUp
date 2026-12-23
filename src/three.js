// The one place that says where three.js comes from. A module worker has no import map (the page has one, index.html), so code that also runs in a
// worker (stanceWorker.js) imports three.js from here instead of from 'three'. Same address as the import map: the page still loads three.js once.
export * from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
