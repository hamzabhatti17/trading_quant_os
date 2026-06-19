async function main() {
  console.log('Fetching metrics from http://localhost:4000/metrics...');
  try {
    const res = await fetch('http://localhost:4000/metrics');
    const text = await res.text();

    const lines = text.split('\n');
    console.log('Filtering for "quant_signals_created_total" or similar:');
    const matches = lines.filter((line) => line.includes('signals'));
    matches.forEach((m) => console.log(m));
  } catch (err: any) {
    console.error('ERROR:', err.message);
  }
}

main();

export {};
