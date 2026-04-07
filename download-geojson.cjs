const axios = require('axios');
const fs = require('fs');
const path = require('path');

const BASE_URL = 'https://geo.datav.aliyun.com/areas_v3/bound';
const OUTPUT_DIR = path.join(__dirname, 'public', 'geojson');

// Ensure output directory exists
if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

const headers = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
  'Referer': 'https://datav.aliyun.com/'
};

async function downloadFile(adcode, isFull = false) {
  const suffix = isFull ? '_full' : '';
  const filename = `${adcode}${suffix}.json`;
  const url = `${BASE_URL}/${filename}`;
  const filePath = path.join(OUTPUT_DIR, filename);

  if (fs.existsSync(filePath)) {
    console.log(`[SKIP] ${filename} already exists.`);
    return true;
  }

  try {
    console.log(`[DOWNLOADING] ${url}...`);
    const response = await axios.get(url, { headers });
    fs.writeFileSync(filePath, JSON.stringify(response.data));
    console.log(`[SUCCESS] Saved ${filename}`);
    return true;
  } catch (error) {
    console.error(`[ERROR] Failed to download ${filename}: ${error.message}`);
    if (isFull && error.response && error.response.status === 404) {
      console.log(`[FALLBACK] Trying non-full version for ${adcode}...`);
      return await downloadFile(adcode, false);
    }
    return false;
  }
}

async function main() {
  // 1. Download Jiangxi Province (360000)
  await downloadFile('360000', true);

  // Read Jiangxi full data to get all cities
  const jxPath = path.join(OUTPUT_DIR, '360000_full.json');
  if (!fs.existsSync(jxPath)) {
    console.error('Jiangxi full data not found. Aborting.');
    return;
  }

  const jxData = JSON.parse(fs.readFileSync(jxPath, 'utf8'));
  const cities = jxData.features.map(f => f.properties.adcode);

  // 2. Download all cities in Jiangxi
  for (const cityCode of cities) {
    await downloadFile(cityCode, true);
    // Optional: wait a bit to avoid rate limiting
    await new Promise(resolve => setTimeout(resolve, 500));
    
    // Download counties for this city
    const cityPath = path.join(OUTPUT_DIR, `${cityCode}_full.json`);
    if (fs.existsSync(cityPath)) {
      const cityData = JSON.parse(fs.readFileSync(cityPath, 'utf8'));
      const counties = cityData.features.map(f => f.properties.adcode);
      for (const countyCode of counties) {
        await downloadFile(countyCode, true);
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  }
  
  console.log('Download complete!');
}

main();
