// Run once:  npm run keys
// Creates a .env file with your secret VAPID keys (the "ID card" of your push server).
const fs = require('fs');
const crypto = require('crypto');
const webpush = require('web-push');

if (fs.existsSync('.env')) {
  console.log('.env already exists. Delete it first if you really want new keys.');
  process.exit(0);
}

const keys = webpush.generateVAPIDKeys();
const text = [
  `VAPID_PUBLIC_KEY=${keys.publicKey}`,
  `VAPID_PRIVATE_KEY=${keys.privateKey}`,
  'VAPID_SUBJECT=mailto:you@example.com',
  'PORT=3000',
  `SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}`,
  'DATABASE_URL=paste-your-neon-connection-string-here',
  ''
].join('\n');

fs.writeFileSync('.env', text);
console.log('Done! .env file created. Open it and change you@example.com to your real email.');
