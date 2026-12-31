// C preview serves the verified editorial excerpts already present in the profile HTML.
export default function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  return res.status(200).json({available:false,source:'profile_html'});
}