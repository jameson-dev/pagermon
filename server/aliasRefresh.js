// Shared alias refresh: re-links recent messages to their best-matching alias in small
// id-range batches, so the SQLite database is never locked for long.
// Used by the "Refresh Aliases" button (routes/api.js) and the scheduled job (app.js).
var nconf = require('nconf');

var running = false;

module.exports = function runAliasRefresh(db, logger, source) {
  if (running) {
    logger.main.info((source || 'Alias refresh') + ': already running, skipping');
    return false;
  }
  running = true;
  nconf.load();
  var dbtype = nconf.get('database:type');
  var refreshDays = parseInt(nconf.get('global:aliasRefreshDays'), 10) || 30;
  var cutoff = Math.floor(Date.now() / 1000) - refreshDays * 86400;
  var batchSize = 5000;
  var started = Date.now();
  var label = source || 'Alias refresh';

  // clear the flag up front so the admin page stops nagging while the refresh runs
  nconf.set('database:aliasRefreshRequired', 0);
  nconf.save();

  var aliasSubquery = function () {
    this.select('id')
      .from('capcodes')
      .where(db.ref('messages.address'), 'like', db.ref('capcodes.address'))
      .modify(function (queryBuilder) {
        if (dbtype == 'oracledb')
          queryBuilder.orderByRaw(`REPLACE("address", '_', '%') DESC`);
        else
          queryBuilder.orderByRaw(`REPLACE(address, '_', '%') DESC`)
      })
      .limit(1)
  };

  var finish = function (err) {
    running = false;
    if (err) {
      logger.main.error(label + ' failed: ' + err);
      // put the flag back so it is retried
      nconf.load();
      nconf.set('database:aliasRefreshRequired', 1);
      nconf.save();
      return;
    }
    logger.main.info(label + ' finished in ' + Math.round((Date.now() - started) / 1000) + 's');
  };

  Promise.all([
    db('messages').max('id as maxId'),
    db('messages').min('id as minId').where('timestamp', '>=', cutoff)
  ]).then((results) => {
    var maxId = (results[0] && results[0][0] && results[0][0].maxId) || 0;
    var minId = (results[1] && results[1][0] && results[1][0].minId) || (maxId + 1);
    logger.main.info(label + ' started: messages from the last ' + refreshDays + ' days (ids ' + minId + '-' + maxId + ') in batches of ' + batchSize);
    var runBatch = function (fromId) {
      if (fromId > maxId) return finish();
      db('messages').update('alias_id', aliasSubquery)
        .where('id', '>', fromId)
        .andWhere('id', '<=', fromId + batchSize)
        .then(() => {
          var next = fromId + batchSize;
          if (((next - minId + 1) / batchSize) % 10 === 0)
            logger.main.info(label + ' progress: ' + Math.min(100, Math.round((next - minId + 1) / (maxId - minId + 1) * 100)) + '%');
          setTimeout(runBatch, 100, next);
        })
        .catch(finish);
    };
    runBatch(minId - 1);
  }).catch(finish);
  return true;
};
