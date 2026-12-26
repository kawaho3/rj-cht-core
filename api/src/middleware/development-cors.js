// Only the local webapp, API and standalone proxy may read credentialed responses in development.
const origins = ['localhost', '127.0.0.1', '[::1]'].flatMap(host => [
  `http://${host}:4200`, `http://${host}:5988`, `http://${host}:8080`, `https://${host}:8443`,
]);

module.exports = (req, res, next) => {
  res.vary('Origin');
  const origin = origins.find(allowed => allowed === req.headers.origin);
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS, HEAD, DELETE');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  next();
};
