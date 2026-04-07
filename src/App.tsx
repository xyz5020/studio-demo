/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useRef } from 'react';
import AMapLoader from '@amap/amap-jsapi-loader';
import axios from 'axios';
import * as topojson from 'topojson-client';
import { ArrowLeft, Map as MapIcon, Loader2 } from 'lucide-react';

const JIANGXI_ADCODE = '360000';

function getGeoJsonUrls(adcode: string) {
  return [`/geojson/${adcode}_full.json`, `/geojson/${adcode}.json`];
}

function isGeoJsonResponse(data: any, contentType?: string) {
  if (contentType && !contentType.includes('application/json')) {
    return false;
  }

  if (!data || typeof data !== 'object') {
    return false;
  }

  return data.type === 'FeatureCollection' || data.type === 'Feature' || data.type === 'Topology';
}

function collectMaskCoordsFromGeometry(geometry: any) {
  if (!geometry) return [];

  if (geometry.type === 'Polygon') {
    return [geometry.coordinates];
  }

  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates;
  }

  return [];
}

function collectMaskCoords(geoJSON: any) {
  if (!geoJSON) return [];

  if (geoJSON.type === 'FeatureCollection') {
    return geoJSON.features.flatMap((feature: any) =>
      collectMaskCoordsFromGeometry(feature.geometry)
    );
  }

  if (geoJSON.type === 'Feature') {
    return collectMaskCoordsFromGeometry(geoJSON.geometry);
  }

  return collectMaskCoordsFromGeometry(geoJSON);
}

function getGeoJsonFeatures(geoJSON: any) {
  if (!geoJSON) return [];

  if (geoJSON.type === 'FeatureCollection') {
    return geoJSON.features || [];
  }

  if (geoJSON.type === 'Feature') {
    return [geoJSON];
  }

  return [];
}

export default function App() {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const geojsonLayerRef = useRef<any>(null);
  const fitZoomRef = useRef<number | null>(null);
  const fitZoomTimeoutRef = useRef<any>(null);
  const historyRef = useRef<{adcode: string, name: string}[]>([]);
  const [currentMap, setCurrentMap] = useState(JIANGXI_ADCODE);
  const [mapHistory, setMapHistory] = useState<{adcode: string, name: string}[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    historyRef.current = mapHistory;
  }, [mapHistory]);

  useEffect(() => {
    // We need to set window._AMapSecurityConfig before loading AMap
    (window as any)._AMapSecurityConfig = {
      securityJsCode: import.meta.env.VITE_AMAP_SECURITY_CODE || '',
    };

    AMapLoader.load({
      key: import.meta.env.VITE_AMAP_KEY || '',
      version: '2.0',
      plugins: ['AMap.GeoJSON', 'AMap.Polygon'],
    }).then((AMap) => {
      if (!mapContainerRef.current) return;

      const map = new AMap.Map(mapContainerRef.current, {
        zoom: 7,
        center: [115.892151, 28.676493],
        layers: [
          new AMap.TileLayer.Satellite()
        ],
      });

      map.on('zoomend', () => {
        if (historyRef.current.length > 0 && fitZoomRef.current !== null) {
          const currentZoom = map.getZoom();
          // If the user zooms out by 1.5 levels from the initial fit zoom
          if (currentZoom <= fitZoomRef.current - 1.5) {
            fitZoomRef.current = null; // Prevent multiple triggers
            const prev = historyRef.current[historyRef.current.length - 1];
            setMapHistory(prevHistory => prevHistory.slice(0, -1));
            loadMapData(prev.adcode, prev.name);
          }
        }
      });

      mapRef.current = map;
      
      loadMapData(JIANGXI_ADCODE, 'Jiangxi');
    }).catch(e => {
      console.error(e);
      setLoading(false);
    });

    return () => {
      if (mapRef.current) {
        mapRef.current.destroy();
      }
    };
  }, []);

  const fetchGeoJson = async (adcode: string) => {
    for (const url of getGeoJsonUrls(adcode)) {
      try {
        const response = await axios.get(url);
        const contentType = response.headers['content-type'];

        if (isGeoJsonResponse(response.data, contentType)) {
          return response.data;
        }
      } catch (error: any) {
        if (error?.response?.status && error.response.status !== 404) {
          throw error;
        }
      }
    }

    throw new Error(`No GeoJSON file found for adcode ${adcode}`);
  };

  const loadMapData = async (adcode: string, name: string) => {
    setLoading(true);
    try {
      const AMap = (window as any).AMap;
      if (!AMap || !mapRef.current) return;

      // Clear all overlays (polygons, labels, etc.) before fetching new data
      if (mapRef.current) {
        mapRef.current.clearMap();
      }
      geojsonLayerRef.current = null;

      // 1. Fetch map data from local file
      let rawData = await fetchGeoJson(adcode);
      let geoJSON: any = rawData;
      
      let maskCoords: any[] = [];

      // If it's TopoJSON, convert to GeoJSON
      if (rawData.type === 'Topology') {
        const objectKey = Object.keys(rawData.objects)[0]; // e.g. "省市界"
        geoJSON = topojson.feature(rawData, rawData.objects[objectKey] as any);
        
        // Merge all geometries to get the outer boundary for the mask
        const merged = topojson.merge(rawData, rawData.objects[objectKey].geometries);
        // topojson.merge returns a MultiPolygon
        if (merged && merged.coordinates) {
          maskCoords = merged.coordinates.flat();
        }
      } else {
        // Standard GeoJSON may contain multiple city polygons for the province.
        // We need all of them so the mask clips everything outside Jiangxi.
        maskCoords = collectMaskCoords(geoJSON);
      }

      const subFeatures = getGeoJsonFeatures(geoJSON);

      // 3. Update Map Mask (using AMap's built-in mask)
      if (maskCoords && maskCoords.length > 0) {
        mapRef.current.setMask(maskCoords);
      }

      // 4. Draw sub-regions
      let subPolygons: any[] = [];
      const overlays: any[] = [];

      subFeatures.forEach((feature: any) => {
        const geometry = feature?.geometry;
        const lnglats = geometry?.coordinates;

        if (!geometry || !lnglats) {
          return;
        }

        const polygon = new AMap.Polygon({
          path: lnglats,
          fillOpacity: 0,
          fillColor: '#3b82f6',
          strokeColor: '#60a5fa',
          strokeWeight: 2,
          strokeOpacity: 0.9,
          cursor: 'pointer',
        });

        subPolygons.push(polygon);
        overlays.push(polygon);

        const handleMouseOver = () => {
          polygon.setOptions({ fillOpacity: 0.12, fillColor: '#60a5fa' });
        };

        const handleMouseOut = () => {
          polygon.setOptions({ fillOpacity: 0, fillColor: '#3b82f6' });
        };

        const handleDrillDown = () => {
          const props = feature?.properties || {};
          const regionName = props.name || props.NAME;
          const regionAdcode = props.adcode || props.PAC;

          if (props.level === 'street') {
            return;
          }

          if (regionAdcode && regionAdcode.toString() !== adcode) {
            setMapHistory(prev => [...prev, { adcode, name }]);
            loadMapData(regionAdcode.toString(), regionName);
          }
        };

        polygon.on('mouseover', handleMouseOver);
        polygon.on('mouseout', handleMouseOut);
        polygon.on('click', handleDrillDown);

        const regionName = feature?.properties?.name || feature?.properties?.NAME;
        let center = feature?.properties?.center;

        if (!center && lnglats && Array.isArray(lnglats) && lnglats.length > 0) {
          let minLng = Infinity;
          let maxLng = -Infinity;
          let minLat = Infinity;
          let maxLat = -Infinity;

          const processPoint = (pt: any) => {
            if (Array.isArray(pt) && pt.length >= 2 && typeof pt[0] === 'number') {
              minLng = Math.min(minLng, pt[0]);
              maxLng = Math.max(maxLng, pt[0]);
              minLat = Math.min(minLat, pt[1]);
              maxLat = Math.max(maxLat, pt[1]);
            } else if (Array.isArray(pt)) {
              pt.forEach(processPoint);
            }
          };

          processPoint(lnglats);

          if (minLng !== Infinity) {
            center = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
          }
        }

        if (regionName && center) {
          const text = new AMap.Text({
            text: regionName,
            anchor: 'center',
            position: center,
            style: {
              'background-color': 'transparent',
              'border-width': 0,
              'text-align': 'center',
              'font-size': '12px',
              'color': '#ffffff',
              'font-weight': 'bold',
              'text-shadow': '1px 1px 2px #000000',
              'cursor': 'pointer',
            },
          });

          text.on('mouseover', handleMouseOver);
          text.on('mouseout', handleMouseOut);
          text.on('click', handleDrillDown);
          overlays.push(text);
        }
      });

      geojsonLayerRef.current = overlays;
      mapRef.current.add(overlays);
      
      // Fit map to the new boundaries
      // Pass the collected subPolygons so it doesn't try to fit the inverted mask (which covers the whole world)
      if (subPolygons.length > 0) {
        fitZoomRef.current = null; // Ignore zoom events during animation
        if (fitZoomTimeoutRef.current) {
          clearTimeout(fitZoomTimeoutRef.current);
        }
        
        // Use smaller padding [top, right, bottom, left] to make the map zoom in more
        mapRef.current.setFitView(subPolygons, false, [10, 10, 10, 10]);
        
        // Record the zoom level after fitting animation completes
        fitZoomTimeoutRef.current = setTimeout(() => {
          if (mapRef.current) {
            fitZoomRef.current = mapRef.current.getZoom();
          }
        }, 800);
      }
      setCurrentMap(adcode);

    } catch (error) {
      console.error('Failed to load map data:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleBack = () => {
    if (mapHistory.length > 0) {
      const prev = mapHistory[mapHistory.length - 1];
      setMapHistory(prevHistory => prevHistory.slice(0, -1));
      loadMapData(prev.adcode, prev.name);
    }
  };

  return (
    <div className="w-full h-screen flex flex-col bg-slate-900 relative overflow-hidden font-sans">
      {/* Header / Controls */}
      <div className="absolute top-6 left-6 z-10 flex flex-col gap-4">
        {mapHistory.length > 0 && (
          <button
            onClick={handleBack}
            className="flex items-center gap-2 px-4 py-2 bg-white text-slate-700 rounded-lg shadow-md hover:bg-slate-50 hover:text-blue-600 transition-all border border-slate-200 font-medium cursor-pointer"
          >
            <ArrowLeft size={18} />
            Back to {mapHistory[mapHistory.length - 1].name}
          </button>
        )}
        
        <div className="bg-white/90 backdrop-blur-sm p-4 rounded-lg shadow-sm border border-slate-200 max-w-xs">
          <div className="flex items-center gap-2 text-blue-600 mb-2">
            <MapIcon size={20} />
            <h3 className="font-semibold">Map Info</h3>
          </div>
          <p className="text-sm text-slate-600">
            Current Level: <span className="font-medium text-slate-900">
              {mapHistory.length === 0 ? 'Province (省)' : mapHistory.length === 1 ? 'City (市)' : 'County/District (区县)'}
            </span>
          </p>
          <p className="text-xs text-slate-500 mt-2">
            The map uses AMap satellite tiles. Click on any region to drill down to its sub-regions.
          </p>
        </div>
      </div>

      {/* Loading Overlay */}
      {loading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 bg-white p-6 rounded-xl shadow-lg border border-slate-100">
            <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
            <p className="text-slate-600 font-medium">Loading Map Data...</p>
          </div>
        </div>
      )}

      {/* Map Container */}
      <div ref={mapContainerRef} className="flex-1 w-full h-full min-h-0" />
    </div>
  );
}
