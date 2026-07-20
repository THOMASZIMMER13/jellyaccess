const http = require('http');
const fs = require('fs');
const IPA = 'C:/Users/tom/Desktop/JellyAccess-ipa/JellyAccess.ipa';
http.createServer((req, res) => {
  if (req.url === '/' ) {
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
    return res.end('<h1>JellyAccess</h1><p><a href="/JellyAccess.ipa">Telecharger JellyAccess.ipa</a></p>');
  }
  const stat = fs.statSync(IPA);
  res.writeHead(200, {'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="JellyAccess.ipa"','Content-Length':stat.size});
  fs.createReadStream(IPA).pipe(res);
}).listen(8081,'0.0.0.0',()=>console.log('ipa sur 0.0.0.0:8081'));
