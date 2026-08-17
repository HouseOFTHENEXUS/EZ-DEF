// Run every dependency-free test module in one Node process. This avoids
// relying on newer test-isolation flags while remaining portable to Node 20.
import './timing-core.test.mjs';
import './threat-core.test.mjs';
