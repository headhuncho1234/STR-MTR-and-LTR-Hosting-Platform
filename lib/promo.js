// Signed, time-limited offer tokens. The secret never leaves the server.
const crypto = require('crypto');
function secret(){ return process.env.PROMO_SECRET || process.env.STRIPE_SECRET_KEY || ''; }
function sign(body){ return crypto.createHmac('sha256', secret()).update(body).digest('hex'); }
function issue(minutes){
  const now = Date.now(), exp = now + minutes * 60000, nonce = crypto.randomBytes(6).toString('hex');
  const body = `${now}.${exp}.${nonce}`;
  return { token: `${body}.${sign(body)}`, now, expiresAt: exp };
}
// valid = genuine signature AND checkout started before the offer expired (30s grace for network lag)
function verify(token){
  try{
    if (!secret() || !token) return false;
    const [start, exp, nonce, sig] = String(token).split('.');
    if (!start || !exp || !nonce || !sig) return false;
    const good = sign(`${start}.${exp}.${nonce}`);
    if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return false;
    return Date.now() <= Number(exp) + 30000;
  }catch(e){ return false; }
}
module.exports = { issue, verify, secret };
