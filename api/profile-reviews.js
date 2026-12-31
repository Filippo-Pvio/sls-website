// Profiles link to Google Maps directly. No Places calls.
export default function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  return res.status(200).json({available:false,source:'external_link'});
}