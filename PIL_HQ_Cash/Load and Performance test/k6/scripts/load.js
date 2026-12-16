// ============================================================
//  HQ Cash Application — Load Test
//  Purpose : Verify normal expected concurrent usage performs within SLA
//  VUs     : ramps to 20
//  Duration: ~6 minutes (1m ramp-up, 4m hold, 1m ramp-down)
//  Run     : k6 run scripts/load.js
// ============================================================
import { THRESHOLDS } from '../config/config.js';
import { runJourney } from './journey.js';

export const options = {
  stages: [
    { duration: '1m', target: 20 },
    { duration: '4m', target: 20 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    ...THRESHOLDS,
    success_rate: ['rate>0.95'],
  },
  tags: { testType: 'load', appName: 'HQ-Cash-Application' },
};

export default function () {
  runJourney();
}

export function handleSummary(data) {
  const p95 = data.metrics.http_req_duration?.values?.['p(95)'];
  const errRate = data.metrics.http_req_failed?.values?.rate;
  const passed = (errRate ?? 1) < 0.05;

  console.log('\n========================================');
  console.log('  HQ CASH APPLICATION — LOAD TEST SUMMARY');
  console.log('========================================');
  console.log(`  Status          : ${passed ? 'PASSED' : 'FAILED'}`);
  console.log(`  p95 Duration    : ${p95 ? p95.toFixed(0) + ' ms' : 'N/A'}`);
  console.log(`  Error Rate      : ${errRate !== undefined ? (errRate * 100).toFixed(2) + '%' : '0%'}`);
  console.log('========================================\n');

  return {
    './results/json/load_results.json': JSON.stringify(data, null, 2),
  };
}
