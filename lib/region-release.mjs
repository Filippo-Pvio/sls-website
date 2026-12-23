// Disabled by default outside preview. Existing regional release remains independent.
export function pilotEnabled(env=process.env){
  return env.VERCEL_ENV==='preview' || (env.VERCEL_ENV==='production' &&
    env.SLS_REGIONS_RELEASE==='1' && env.SLS_REGIONS_PILOT4==='1')
}
