// These keys do not change the inventory. Keep unknown parameters out of the index.
const neutral = new Set(['gclid','gbraid','wbraid','msclkid','fbclid','dclid','_gl','_ga',
  '_vercel_share','x-vercel-protection-bypass','x-vercel-set-bypass-cookie'])
export function neutralQuery(params){
  return [...params.keys()].every(key=>neutral.has(key)||/^utm_[a-z0-9_]+$/i.test(key))
}
