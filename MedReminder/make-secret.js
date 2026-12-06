// Run:  npm run secret
// Prints a long random text. Use it as SESSION_SECRET (it signs the login cookie).
console.log(require('crypto').randomBytes(32).toString('hex'));
