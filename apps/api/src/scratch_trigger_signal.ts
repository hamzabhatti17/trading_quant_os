async function main() {
  const signalData = {
    strategy_id: '19f76440-c78c-42fa-890e-7517db5e7ad5',
    asset_class: 'crypto',
    pair: 'BTCUSDT',
    type: 'paper',
    entry_price: 65000,
    sl_price: 64000,
    tp_price: 68000,
    direction: 'long',
  };

  console.log('Sending POST to http://localhost:4000/api/signals...');
  try {
    const res = await fetch('http://localhost:4000/api/signals', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(signalData),
    });

    console.log('STATUS:', res.status);
    const data = await res.json();
    console.log('RESPONSE:', JSON.stringify(data, null, 2));
  } catch (err: any) {
    console.error('ERROR:', err.message);
  }
}

main();

export {};
