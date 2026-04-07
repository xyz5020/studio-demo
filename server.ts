import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import axios from "axios";

async function startServer() {
  const app = express();
  const PORT = 3000;

  // API routes FIRST
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // Proxy route for map data to bypass CORS/403
  app.get("/api/map/:adcode", async (req, res) => {
    try {
      const { adcode } = req.params;
      const { full } = req.query;
      
      const suffix = full === 'true' ? '_full' : '';
      const url = `https://geo.datav.aliyun.com/areas_v3/bound/${adcode}${suffix}.json`;
      
      const response = await axios.get(url, {
        headers: {
          // Sometimes adding a referer or user-agent helps bypass 403
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
          'Referer': 'https://datav.aliyun.com/'
        }
      });
      
      res.json(response.data);
    } catch (error: any) {
      console.error(`Error fetching map data for ${req.params.adcode}:`, error.message);
      res.status(error.response?.status || 500).json({ error: 'Failed to fetch map data' });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
