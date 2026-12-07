// The npm 1.0.4 release omits the local variable declaration present in Enketo's Git pin.
const fs = require('node:fs');

const declareType = (path, original, replacement) => {
  const file = require.resolve(`leaflet-draw/dist/${path}`);
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(replacement)) {
    return;
  }
  if (!source.includes(original)) {
    throw new Error(`Could not apply Enketo's Leaflet.draw fix to ${path}`);
  }
  fs.writeFileSync(file, source.replace(original, replacement));
};

declareType(
  'leaflet.draw-src.js',
  'units,\n\t\t\t\tprecision = L.Util.extend',
  'units,\n\t\t\t\ttype,\n\t\t\t\tprecision = L.Util.extend',
);
declareType(
  'leaflet.draw.js',
  'var a,n,o=L.Util.extend({},t,o);return i?(n=["ha","m"],type=typeof i',
  'var a,n,type,o=L.Util.extend({},t,o);return i?(n=["ha","m"],type=typeof i',
);
