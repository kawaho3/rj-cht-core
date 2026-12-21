import * as $ from 'jquery';
import { POUCHDB_OPTIONS } from './constants';
import * as bootstrapper from '../js/bootstrapper';

// While we already do this earlier in the index.html we have to check again for Karma
// tests as they don't hit that code
if (!window.startupTimes) {
  window.startupTimes = {};
}
window.startupTimes.firstCodeExecution = performance.now();

window.PouchDB = require('pouchdb-browser').default;
window.$ = window.jQuery = require('jquery');

// Enable jQuery support for self-closing xml tags
// https://jquery.com/upgrade-guide/3.5/
const rxhtmlTag = /<(?!area|br|col|embed|hr|img|input|link|meta|param)(([a-z][^/\0>\x20\t\r\n\f]*)[^>]*)\/>/gi;
// eslint-disable-next-line no-import-assign
Object.defineProperties($, {
  htmlPrefilter: { value: (html) => html.replace(rxhtmlTag, '<$1></$2>') }
});

// Resolve the session and initial replication before downloading the Angular application.
bootstrapper(POUCHDB_OPTIONS)
  .then(async () => {
    window.startupTimes.bootstrapped = performance.now();
    const { startApplication } = await import('./start-application');
    return startApplication();
  })
  .catch(err => {
    console.error('Error bootstrapping', err);
    setTimeout(() => {
      // retry initial replication automatically after one minute
      window.location.reload();
    }, 60 * 1000);
  });
