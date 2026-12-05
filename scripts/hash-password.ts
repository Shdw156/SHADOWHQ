// npm run hash-password -- 'my long password'
// Prints a PBKDF2 hash to store as the TCF_ADMIN_PASSWORD_HASH secret. The password itself is never stored.
import { hashPassword } from '../src/lib/crypto.ts';
const pw = process.argv[2];
if (!pw || pw.length < 12) {
  console.error('Give a password of 12+ characters: npm run hash-password -- \'your password\'');
  process.exit(1);
}
console.log(await hashPassword(pw));
