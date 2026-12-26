const { replicationTrace } = require('@utils/replication-trace');
const utils = require('@utils');
const waitForDatabase = require('@utils/wait-for-database');
const constants = require('@constants');
const _ = require('lodash');
const placeFactory = require('@factories/cht/contacts/place');
const personFactory = require('@factories/cht/contacts/person');
const userFactory = require('@factories/cht/users/users');
const { CONTACT_TYPES } = require('@medic/constants');

describe('server', () => {
  describe('JSON-only endpoints', () => {
    it('should require application/json Content-Type header', () => {
      const opts = {
        method: 'POST',
        path: '/login',
        json: false
      };

      return utils.requestOnTestDb(opts)
        .then(() => expect.fail('should have thrown'))
        .catch(e => {
          expect(e.body).to.equal('Content-Type must be application/json');
        });
    });
  });

  describe('response compression', () => {
    const requestWrapper = async (options) => {
      const opts =  { path: '/', gzip: true, resolveWithFullResponse: true, ...options };

      const res = await utils.request(opts);
      return { res, body: res.body };
    };

    it('compresses proxied CouchDB application/json requests which send accept-encoding gzip headers', () => {
      const options = { path: '/medic/_all_docs' };

      return requestWrapper(options).then(({res}) => {
        expect(res.headers.get('content-encoding')).to.equal('gzip');
        expect(res.headers.get('content-type')).to.equal('application/json');
      });
    });

    it('compresses proxied CouchDB application/json requests which send accept-encoding deflate headers', () => {
      const options = {
        path: '/medic/_all_docs',
        gzip: false,
        headers: { 'Accept-Encoding': 'deflate' }
      };

      return requestWrapper(options).then(({res}) => {
        expect(res.headers.get('content-encoding')).to.equal('deflate');
        expect(res.headers.get('content-type')).to.equal('application/json');
      });
    });

    it('does not compress when no accept-encoding headers are sent', () => {
      const options = {
        path: '/medic/_all_docs',
        gzip: false
      };

      return requestWrapper(options).then(({res}) => {
        expect(res.headers.get('content-type')).to.equal('application/json');
        expect(res.headers.get('content-encoding')).to.be.null;
      });
    });

    it('compresses audited endpoints responses', () => {
      // compression threshold is 1024B
      const options = {
        path: '/medic/_bulk_docs',
        method: 'POST',
        body: {
          docs: [
            { _id: 'sample_doc' }, { _id: 'sample_doc2' }, { _id: 'sample_doc3' },
            { _id: 'sample_doc4' }, { _id: 'sample_doc5' }, { _id: 'sample_doc6' },
            { _id: 'sample_doc7' }, { _id: 'sample_doc8' }, { _id: 'sample_doc9' },
            { _id: 'sample_doc7' }, { _id: 'sample_doc8' }, { _id: 'sample_doc9' },
            { _id: 'sample_doc7' }, { _id: 'sample_doc8' }, { _id: 'sample_doc9' },
            { _id: 'sample_doc7' }, { _id: 'sample_doc8' }, { _id: 'sample_doc9' },
          ]
        }
      };

      return requestWrapper(options).then(({res, body}) => {
        expect(res.headers.get('content-type')).to.equal('application/json; charset=utf-8');
        expect(res.headers.get('content-encoding')).to.equal('gzip');
        expect(_.omit(body[0], 'rev')).to.eql({ id: 'sample_doc', ok: true });
        expect(_.omit(body[1], 'rev')).to.eql({ id: 'sample_doc2', ok: true });
        expect(_.omit(body[2], 'rev')).to.eql({ id: 'sample_doc3', ok: true });
      });
    });

    it('compresses compressible CouchDB doc attachments (text/plain)', () => {
      return utils
        .getDoc('sample_doc')
        .then(doc => {
          const options = {
            path: '/medic/sample_doc/attach',
            body: 'my-attachment-content',
            headers: { 'Content-Type': 'text/plain' },
            method: 'PUT',
            json: false,
            qs: { rev: doc._rev }
          };

          return requestWrapper(options);
        })
        .then(({body}) => {
          const options = {
            path: '/medic//sample_doc/attach',
            json: false,
            qs: { rev: body.rev }
          };

          return requestWrapper(options);
        })
        .then(({res, body}) => {
          expect(res.headers.get('content-type')).to.equal('text/plain');
          expect(res.headers.get('content-encoding')).to.equal('gzip');
          expect(body).to.equal('my-attachment-content');
        });
    });

    it('compresses compressible CouchDB doc attachments (application/xml)', () => {
      const xml = '<contact><_id>689960f3-edc2-429b-92f7-96799b3db7d5</_id><patient_id>40599</patient_id>' +
                  '<name>Person 1.1.2.1</name><date_of_birth /><sex /><parent><contact><phone />' +
                  '<name>Person 1.1.2.1</name></contact></parent></contact>';
      return utils
        .getDoc('sample_doc2')
        .then(doc => {
          const options = {
            path: '/medic/sample_doc2/attach',
            body: xml,
            json: false,
            headers: { 'Content-Type': 'application/xml' },
            method: 'PUT',
            qs: { rev: doc._rev }
          };

          return requestWrapper(options);
        })
        .then(({body}) => {
          const options = {
            path: '/medic/sample_doc2/attach',
            qs: { rev: body.rev }
          };

          return requestWrapper(options);
        })
        .then(({res, body}) => {
          expect(res.headers.get('content-type')).to.equal('application/xml');
          expect(res.headers.get('content-encoding')).to.equal('gzip');
          expect(body).to.equal(xml);
        });
    });

    it('does not compress uncompressible CouchDB doc attachments (image/png)', async () => {
      const png = '<contact><_id>689960f3-edc2-429b-92f7-96799b3db7d5</_id><patient_id>40599</patient_id>' +
                  '<name>Person 1.1.2.1</name><date_of_birth /><sex /><parent><contact><phone />' +
                  '<name>Person 1.1.2.1</name></contact></parent></contact>';
      const doc = await utils.getDoc('sample_doc2');
      const options = {
        path: '/medic/sample_doc2/attach',
        body: png,
        headers: { 'Content-Type': 'image/png' },
        method: 'PUT',
        qs: { rev: doc._rev },
      };
      const { body } = await requestWrapper(options);
      const getAttachmentOptions = {
        path: '/medic/sample_doc2/attach',
        qs: { rev: body.rev },
        json: false,
      };
      const { res, body: attachmentBody } = await requestWrapper(getAttachmentOptions);
      expect(res.headers.get('content-type')).to.equal('image/png');
      expect(res.headers.get('content-encoding')).to.be.null;
      expect(attachmentBody).to.equal(png);
    });
  });

  describe('API changes feed', () => {
    it('should respond to changes even after services are restarted', async () => {
      await utils.stopHaproxy();
      await utils.waitForApiCrash();
      await utils.startHaproxy();

      await utils.listenForApi();
      await utils.delayPromise(5000);

      const forms = await utils.db.allDocs({
        start_key: 'form:',
        end_key: 'form:\ufff0',
        include_docs: true,
        limit: 1,
      });
      const formDoc = forms.rows[0].doc;
      delete formDoc._attachments['form.html'];
      delete formDoc._attachments['model.xml'];
      await utils.saveDoc(formDoc);
      const updatedFormDoc = await utils.getDoc(formDoc._id);
      expect(updatedFormDoc._attachments).to.have.keys(['xml', 'form.html', 'model.xml']);
    });
  });

  describe('DNS resolver', () => {
    it('nginx should resolve updated api ips', async () => {
      await utils.stopHaproxy();
      await utils.stopApi();
      await utils.startHaproxy();
      await utils.startApi();
      await utils.delayPromise(5000);

      await utils.request({ path: '/api/info' });

      await utils.stopHaproxy();
      await utils.stopApi();
      await utils.startApi(false);
      await utils.startHaproxy();

      await utils.delayPromise(2000);
      await utils.listenForApi();
    });

    it('should work after restarting CouchDb @docker', async () => {
      await utils.stopCouchDb();
      await utils.startCouchDb();

      await utils.delayPromise(1000);
      await utils.listenForApi();

      // /api/info can succeed while the reopened cluster still rejects proxied database reads.
      const info = await waitForDatabase(utils.requestOnTestDb);
      expect(info.db_name).to.equal(constants.DB_NAME);
      expect(info.doc_count).to.be.at.least(0);
    });
  });

  describe('Request ID propagated to haproxy', () => {
    const ID_REGEX = /[,|\s]([0-9a-f]{12})[,|\s]/;

    const getReqId = (logLine) => {
      if (ID_REGEX.test(logLine)) {
        const match = logLine.match(ID_REGEX);
        return match?.[1];
      }
    };

    describe('for online users', () => {
      it('should propagate ID via proxy', async () => {
        const collectApiLogs = await utils.collectApiLogs(/\/_all_docs\?limit=1/);
        const collectHaproxyLogs = await utils.collectHaproxyLogs(/\/_all_docs\?limit=1/);

        const result = await utils.request('/medic/_all_docs?limit=1');
        await utils.delayPromise(500); // wait for everything to get logged

        const apiLogs = (await collectApiLogs()).filter(log => log.length);
        const haproxyLogs = (await collectHaproxyLogs()).filter(log => log.length);

        expect(result.rows.length).to.equal(1);
        expect(apiLogs.length).to.equal(2);
        const apiReqId = getReqId(apiLogs[0]);
        const haproxyReqId = getReqId(haproxyLogs[0]);

        expect(apiReqId.length).to.equal(12);
        expect(haproxyReqId).to.equal(apiReqId);
      });

      it('should propagate ID via PouchDb', async () => {
        const collectApiLogs = await utils.collectApiLogs(/hydrate/);
        const collectHaproxyLogs = await utils.collectHaproxyLogs(/.*/);

        const result = await utils.request({ path: '/api/v1/hydrate', qs: { doc_ids: [constants.USER_CONTACT_ID] }});
        await utils.delayPromise(500); // wait for everything to get logged

        const apiLogs = (await collectApiLogs()).filter(log => log.length);
        const haproxyLogs = (await collectHaproxyLogs()).filter(log => log.length);

        expect(result.length).to.equal(1);
        const reqID = getReqId(apiLogs[0]);

        const haproxyRequests = haproxyLogs.filter(entry => getReqId(entry) === reqID);
        // the user contact has no lineage, so hydration is a single doc read
        expect(haproxyRequests.length).to.equal(2);
        expect(haproxyRequests[0]).to.include('_session');
        expect(haproxyRequests[1]).to.include(constants.USER_CONTACT_ID);
      });

      it('should propagate ID via couch-request', async () => {
        const collectApiLogs = await utils.collectApiLogs(/couch-config-attachments/);
        const collectHaproxyLogs = await utils.collectHaproxyLogs(/.*/);

        await utils.request({ path: '/api/couch-config-attachments' });
        await utils.delayPromise(500); // wait for everything to get logged

        const apiLogs = (await collectApiLogs()).filter(log => log.length);
        const haproxyLogs = (await collectHaproxyLogs()).filter(log => log.length);

        const reqID = getReqId(apiLogs[0]);

        const haproxyRequests = haproxyLogs.filter(entry => getReqId(entry) === reqID);
        expect(haproxyRequests.length).to.equal(3);
        expect(haproxyRequests[0]).to.include('_session');
        expect(haproxyRequests[1]).to.include('_session');
        expect(haproxyRequests[2]).to.include('/_node/_local/_config/attachments');
      });

      it('should use a different id for different requests', async () => {
        const collectApiLogs = await utils.collectApiLogs(/.*/);
        const collectHaproxyLogs = await utils.collectHaproxyLogs(/.*/);

        await utils.request({ path: '/api/couch-config-attachments' });
        await utils.request({ path: '/api/v1/hydrate', qs: { doc_ids: [constants.USER_CONTACT_ID] }});

        const apiLogs = (await collectApiLogs()).filter(log => log.length);
        const haproxyLogs = (await collectHaproxyLogs()).filter(log => log.length);

        const configReqId = apiLogs
          .filter(log => log.includes('couch-config-attachments'))
          .map((log) => getReqId(log))[0];
        const hydrateReqId = apiLogs
          .filter(log => log.includes('hydrate'))
          .map((log) => getReqId(log))[0];

        const haproxyConfigReqs = haproxyLogs.filter(entry => getReqId(entry) === configReqId);
        expect(haproxyConfigReqs.length).to.equal(3);

        const haproxyHydrateReqs = haproxyLogs.filter(entry => getReqId(entry) === hydrateReqId);
        expect(haproxyHydrateReqs.length).to.equal(2);

        expect(hydrateReqId).not.to.equal(configReqId);
      });
    });

    describe('for offline users', () => {
      let reqOptions;
      let offlineUser;
      before(async () => {
        const placeMap = utils.deepFreeze(placeFactory.generateHierarchy());
        const contact = utils.deepFreeze(personFactory.build({ name: 'contact', role: 'chw' }));
        const place = utils.deepFreeze({ ...placeMap.get(CONTACT_TYPES.CLINIC), contact: { _id: contact._id } });
        offlineUser = utils.deepFreeze(userFactory.build({
          username: 'offline-user-id',
          place: place._id,
          contact: {
            _id: 'fixture:user:offline',
            name: 'Offline User',
          },
          roles: ['chw']
        }));

        await utils.saveDocs([contact, ...placeMap.values()]);
        await utils.createUsers([offlineUser]);

        await utils.deletePurgeDbs();

        reqOptions = {
          auth: { username: offlineUser.username, password: offlineUser.password },
        };
      });

      it('should propagate ID via PouchDb requests', async () => {
        const collectApiLogs = await utils.collectApiLogs(/GET \/api\/v1\/replication\/get-ids/);
        const collectHaproxyLogs = await utils.collectHaproxyLogs(/.*/);
        try {
          const reply = await utils.request({ path: '/api/v1/replication/get-ids', ...reqOptions });
          expect(reply.doc_ids_revs).to.be.an('array').that.is.not.empty;
          const api = await collectApiLogs.until(lines => lines.some(line => line.includes('REQ: ') &&
            lines.some(res => res.includes('RES: ') && getReqId(res) === getReqId(line))));
          const reqID = getReqId(api.find(line => line.includes('REQ: ')) || '');
          expect(reqID).to.match(/^[0-9a-f]{12}$/);
          expect(api.filter(line => getReqId(line) === reqID)).to.have.length(2);

          const proxy = await collectHaproxyLogs.until(lines => {
            const requests = replicationTrace(lines, reqID);
            return requests.length >= 10 && requests.at(-1).includes('/medic-test/_all_docs');
          });
          const haproxyRequests = replicationTrace(proxy, reqID);
          expect(haproxyRequests.length).to.be.at.least(10);
          expect(haproxyRequests[0]).to.include('_session');
          const lastRequests = haproxyRequests.slice(-7);
          expect(lastRequests[0]).to.include('/medic-test/_design/medic/_view/contacts_by_depth');
          expect(lastRequests[1]).to.include('/medic-test/_design/medic/_nouveau/docs_by_replication_key');
          expect(lastRequests[2]).to.include('/medic-test-purged-cache/purged-docs-');
          expect(lastRequests[3]).to.include('/medic-test-purged-role-');
          expect(lastRequests[4]).to.include('/medic-test-logs/replication-count-');
          expect(lastRequests[5]).to.include('/medic-test-logs/replication-count-');
          expect(lastRequests[6]).to.include('/medic-test/_all_docs');
          expect(lastRequests[4]).to.include(',GET,');
          expect(lastRequests[5]).to.include(',PUT,');
        } finally {
          collectApiLogs.cancel();
          collectHaproxyLogs.cancel();
        }
      });

      it('should propagate ID via couch requests', async () => {
        const collectApiLogs = await utils.collectApiLogs(/meta/);
        const collectHaproxyLogs = await utils.collectHaproxyLogs(/.*/);

        await utils.request({
          path: `/medic-user-${offlineUser.username}-meta/`,
          method: 'PUT',
          ...reqOptions,
        });
        await utils.delayPromise(500); // wait for everything to get logged

        const apiLogs = (await collectApiLogs()).filter(log => log.length);
        const haproxyLogs = (await collectHaproxyLogs()).filter(log => log.length);

        const reqID = getReqId(apiLogs[0]);

        const haproxyRequests = haproxyLogs.filter(entry => getReqId(entry) === reqID);
        if (haproxyRequests.length !== 7) {
          console.log(JSON.stringify(haproxyRequests, null, 2));
        }
        expect(haproxyRequests.length).to.equal(7);
        expect(haproxyRequests[0]).to.include('_session');
        expect(haproxyRequests[1]).to.include('_session');
        expect(haproxyRequests[2]).to.include(`medic-test-user-${offlineUser.username}-meta`);
        expect(haproxyRequests[3]).to.include(`medic-test-user-${offlineUser.username}-meta`);
        expect(haproxyRequests[4]).to.include(`medic-test-user-${offlineUser.username}-meta`);
        expect(haproxyRequests[5]).to.include(`medic-test-user-${offlineUser.username}-meta/_design/medic-user`);
        expect(haproxyRequests[6]).to.include(`medic-test-user-${offlineUser.username}-meta/_security`);
      });

      // A collector starts with --tail=1 and can include the previous meta request.
      // Both streams must contain the current write before inspecting the exact sequence.
      const proxyTrace = (id, api, proxy) => {
        const lines = api.filter(line => line.includes('/' + id));
        const reqID = getReqId(lines[0] || '');
        const requests = reqID ? proxy.filter(line => getReqId(line) === reqID) : [];
        return { lines, reqID, requests };
      };

      it('ignores the previous meta request and incomplete proxy traces', () => {
        const old = 'aaaaaaaaaaaa';
        const current = 'bbbbbbbbbbbb';
        const api = ['RES: ' + old + ' PUT /user-meta/', 'REQ: ' + current + ' PUT /user-meta/the_doc-new'];
        const proxy = [' ' + old + ' /_session', ' ' + current + ' /_session'];
        const pending = proxyTrace('the_doc-new', api, proxy);
        expect(pending.reqID).to.equal(current);
        expect(pending.requests).to.deep.equal([proxy[1]]);
        expect(proxyTrace('the_doc-missing', api, proxy).requests).to.deep.equal([]);
        api.push('RES: ' + current + ' PUT /user-meta/the_doc-new');
        proxy.push(' ' + current + ' /user-meta/the_doc-new');
        const complete = proxyTrace('the_doc-new', api, proxy);
        expect(complete.lines).to.deep.equal(api.slice(1));
        expect(complete.requests).to.deep.equal(proxy.slice(1));
      });

      it('should propagate ID via proxy', async () => {
        const id = 'the_doc-' + require('node:crypto').randomUUID();
        const collectApiLogs = await utils.collectApiLogs(/the_doc-/);
        const collectHaproxyLogs = await utils.collectHaproxyLogs(/.*/);
        try {
          const result = await utils.request({
            path: `/medic-user-${offlineUser.username}-meta/${id}`,
            method: 'PUT',
            body: { _id: id, value: true },
            ...reqOptions,
          });
          expect(result.ok).to.equal(true);
          expect(result.id).to.equal(id);

          const deadline = Date.now() + 10000;
          let trace;
          do {
            const [api, proxy] = await Promise.all([collectApiLogs(), collectHaproxyLogs()]);
            trace = proxyTrace(id, api, proxy);
            if (trace.lines.length >= 2 && trace.requests.length >= 2) {
              break;
            }
            await utils.delayPromise(50);
          } while (Date.now() < deadline);

          const { lines, reqID, requests: haproxyRequests } = trace;
          expect(reqID).to.match(/^[0-9a-f]{12}$/);
          expect(lines.map(getReqId)).to.deep.equal([reqID, reqID]);
          expect(haproxyRequests.length).to.equal(2);
          expect(haproxyRequests[0]).to.include('_session');
          expect(haproxyRequests[1]).to.include(`/medic-test-user-${offlineUser.username}-meta/${id}`);
        } finally {
          collectApiLogs.cancel();
          collectHaproxyLogs.cancel();
        }
      });
    });

  });

  describe('api startup', () => {
    it('should start up with broken forms', async () => {
      // Start a fresh changes feed after the DNS tests have stopped all three CouchDB nodes.
      await utils.stopApi();
      await utils.startApi();
      const waitForLogs = await utils.waitForApiLogs(/Failed to update xform/);
      const formName = 'broken-' + require('node:crypto').randomUUID();
      const formDoc = {
        _id: `form:${formName}`,
        title: formName,
        type: 'form',
        _attachments: {
          xml: {
            content_type: 'application/octet-stream',
            data: btoa('this is totally not an xml'),
          },
        },
      };
      let receipt;
      try {
        // saveDoc waits for successful form generation, which is impossible for this fixture.
        receipt = await utils.db.put(formDoc);
        expect(receipt.ok).to.equal(true);
        await waitForLogs.promise;
        await utils.stopApi();
        await utils.startApi();
        const stored = await utils.db.get(formDoc._id);
        expect(stored._rev).to.equal(receipt.rev);
        expect(stored._attachments).to.have.keys(['xml']);
      } finally {
        waitForLogs.cancel();
        if (receipt?.ok) {
          await utils.db.remove(await utils.db.get(formDoc._id));
        }
      }
    });
  });
});
