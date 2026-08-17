// Run every dependency-free test module in one Node process. This avoids
// relying on newer test-isolation flags while remaining portable to Node 20.
import './timing-core.test.mjs';
import './threat-core.test.mjs';
import './audio-language.test.mjs';
import './defense-map.test.mjs';
import './session-memory.test.mjs';
import './vol-core.test.mjs';
import './scoring-core.test.mjs';
import './vision-core.test.mjs';
import './rope-core.test.mjs';
import './chassis-core.test.mjs';
import './report-core.test.mjs';
