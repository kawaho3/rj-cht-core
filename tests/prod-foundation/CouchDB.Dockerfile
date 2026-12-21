FROM couchdb:3.5.4
COPY --chown=couchdb:couchdb --chmod=0644 single.ini /opt/couchdb/etc/local.d/single.ini
