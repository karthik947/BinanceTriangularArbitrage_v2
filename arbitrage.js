const { log, error } = console;
const got = require('got');
const events = require('events');
const Websocket = require('ws');
const { sort } = require('fast-sort');

let pairs = [],
  symValJ = {};

const eventEmitter = new events();

const getPairs = async () => {
  const resp = await got('https://api.binance.com/api/v3/exchangeInfo');
  const eInfo = JSON.parse(resp.body);
  const symbols = [
    ...new Set(
      eInfo.symbols
        .filter((d) => d.status === 'TRADING')
        .map((d) => [d.baseAsset, d.quoteAsset])
        .flat()
    ),
  ];
  const validPairs = eInfo.symbols
    .filter((d) => d.status === 'TRADING')
    .map((d) => d.symbol);
  validPairs.forEach((symbol) => {
    symValJ[symbol] = { bidPrice: 0, askPrice: 0 };
  });

  const sMap = {};
  eInfo.symbols.forEach((d) => {
    if (d.status !== 'TRADING') return;
    if (!sMap[d.baseAsset]) sMap[d.baseAsset] = {};
    sMap[d.baseAsset][d.quoteAsset] = d.symbol;
  });

  let s1 = symbols,
    s2 = symbols,
    s3 = symbols;
  s1.forEach((d1) => {
    s2.forEach((d2) => {
      s3.forEach((d3) => {
        if (!(d1 == d2 || d2 == d3 || d3 == d1)) {
          let lv1 = null,
            lv2 = null,
            lv3 = null,
            l1 = '',
            l2 = '',
            l3 = '';

          if (sMap[d1] && sMap[d1][d2]) {
            lv1 = sMap[d1][d2];
            l1 = 'num';
          } else if (sMap[d2] && sMap[d2][d1]) {
            lv1 = sMap[d2][d1];
            l1 = 'den';
          }

          if (sMap[d2] && sMap[d2][d3]) {
            lv2 = sMap[d2][d3];
            l2 = 'num';
          } else if (sMap[d3] && sMap[d3][d2]) {
            lv2 = sMap[d3][d2];
            l2 = 'den';
          }

          if (sMap[d3] && sMap[d3][d1]) {
            lv3 = sMap[d3][d1];
            l3 = 'num';
          } else if (sMap[d1] && sMap[d1][d3]) {
            lv3 = sMap[d1][d3];
            l3 = 'den';
          }

          if (lv1 && lv2 && lv3) {
            pairs.push({
              l1: l1,
              l2: l2,
              l3: l3,
              d1: d1,
              d2: d2,
              d3: d3,
              lv1: lv1,
              lv2: lv2,
              lv3: lv3,
              value: -100,
              tpath: '',
            });
          }
        }
      });
    });
  });
  log(`Finished identifying Arbitrage Paths. Total paths = ${pairs.length}`);
};

const processData = (data) => {
  try {
    data = JSON.parse(data);
    if (data['result'] === null) return;
    //Update JSON
    data.forEach((d) => {
      symValJ[d.s].bidPrice = d.b * 1;
      symValJ[d.s].askPrice = d.a * 1;
    });
    //Perform calculation and send alerts
    pairs.forEach((d) => {
      //continue if price is not updated for any symbol
      if (
        symValJ[d.lv1]['bidPrice'] &&
        symValJ[d.lv2]['bidPrice'] &&
        symValJ[d.lv3]['bidPrice']
      ) {
        //Level 1 calculation
        let lv_calc, lv_str;
        if (d.l1 === 'num') {
          lv_calc = symValJ[d.lv1]['bidPrice'];
          lv_str =
            d.d1 +
            '->' +
            d.lv1 +
            "['bidP']['" +
            symValJ[d.lv1]['bidPrice'] +
            "']" +
            '->' +
            d.d2 +
            '<br/>';
        } else {
          lv_calc = 1 / symValJ[d.lv1]['askPrice'];
          lv_str =
            d.d1 +
            '->' +
            d.lv1 +
            "['askP']['" +
            symValJ[d.lv1]['askPrice'] +
            "']" +
            '->' +
            d.d2 +
            '<br/>';
        }

        //Level 2 calculation
        if (d.l2 === 'num') {
          lv_calc *= symValJ[d.lv2]['bidPrice'];
          lv_str +=
            d.d2 +
            '->' +
            d.lv2 +
            "['bidP']['" +
            symValJ[d.lv2]['bidPrice'] +
            "']" +
            '->' +
            d.d3 +
            '<br/>';
        } else {
          lv_calc *= 1 / symValJ[d.lv2]['askPrice'];
          lv_str +=
            d.d2 +
            '->' +
            d.lv2 +
            "['askP']['" +
            symValJ[d.lv2]['askPrice'] +
            "']" +
            '->' +
            d.d3 +
            '<br/>';
        }

        //Level 3 calculation
        if (d.l3 === 'num') {
          lv_calc *= symValJ[d.lv3]['bidPrice'];
          lv_str +=
            d.d3 +
            '->' +
            d.lv3 +
            "['bidP']['" +
            symValJ[d.lv3]['bidPrice'] +
            "']" +
            '->' +
            d.d1;
        } else {
          lv_calc *= 1 / symValJ[d.lv3]['askPrice'];
          lv_str +=
            d.d3 +
            '->' +
            d.lv3 +
            "['askP']['" +
            symValJ[d.lv3]['askPrice'] +
            "']" +
            '->' +
            d.d1;
        }

        d.tpath = lv_str;
        d.value = parseFloat(parseFloat((lv_calc - 1) * 100).toFixed(3));
      }
    });

    //Send Socket
    eventEmitter.emit(
      'ARBITRAGE',
      sort(pairs.filter((d) => d.value > 0)).desc((u) => u.value)
    );
  } catch (err) {
    error(err);
  }
};

let ws = '';
const wsconnect = () => {
  ws = new Websocket(`wss://stream.binance.com:9443/ws`); //!ticker@arr
  ws.on('open', () => {
    ws.send(
      JSON.stringify({
        method: 'SUBSCRIBE',
        params: ['!ticker@arr'],
        id: 121212131,
      })
    );
  });
  ws.on('error', log);
  ws.on('message', processData);
};

module.exports = { getPairs, wsconnect, eventEmitter };
