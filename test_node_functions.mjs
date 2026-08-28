// Test Node.js functions for v3.1.1b Razorpay integration
import { verifyEnv } from './services/payments/providers/razorpay/client.js';
import { scrubSecrets } from './services/payments/providers/razorpay/crypto.js';

console.log('=== verifyEnv() Test ===');
const envResult = verifyEnv();
console.log(JSON.stringify(envResult, null, 2));

console.log('\n=== scrubSecrets() Test ===');
const testInput = {
    user: 'x',
    api_key: 'sensitive',
    password: 'hunter2',
    nested: {
        authorization: 'Bearer xxx',
        ok: 'yes'
    }
};
const scrubbed = scrubSecrets(testInput);
console.log(JSON.stringify(scrubbed, null, 2));
