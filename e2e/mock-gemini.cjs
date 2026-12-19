const http = require('http');
http
  .createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url.startsWith('/models?'))
        return res.end(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-mock-flash',
                displayName: 'Gemini Mock Flash',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
          }),
        );
      const isRecog = b.includes('Identify the single main garment');
      const out = isRecog
        ? {
            name: 'Burgundy corduroy trousers',
            category: 'bottom',
            subtype: 'trousers',
            colors: ['#6D1F2F'],
            pattern: 'textured',
            material: 'corduroy',
            styles: ['dark-academia'],
            fit: 'regular',
            seasons: ['autumn', 'winter'],
          }
        : { answer: 'MOCK-GEMINI: wear the loafers with the charcoal trousers.', itemIds: [] };
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20 },
        }),
      );
    });
  })
  .listen(8799, () => console.log('mock on 8799'));
