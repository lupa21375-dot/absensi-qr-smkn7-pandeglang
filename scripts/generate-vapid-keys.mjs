import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

const keys = webpush.generateVAPIDKeys();
console.log('Tambahkan nilai ini sebagai Environment Variables di Vercel:');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('VAPID_SUBJECT=mailto:admin@sekolah.sch.id');
console.log('\nJangan commit VAPID_PRIVATE_KEY atau membagikannya ke publik.');
