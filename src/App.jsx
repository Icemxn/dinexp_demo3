import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FALLBACK_DATA } from './data/fallbackData';

const SHEET_URL = 'https://script.google.com/macros/s/AKfycbxEh4SumzkoJSaLmHAOldgAoSeko-leYAtF9LJjVj6Z0tkd_vIh0B9ZbEwtUcw9tCWj/exec';

const CACHE_KEY = 'menu_rows_cache_v1';
const CACHE_TTL_MS = 60 * 60 * 1000;
const MODEL_VIEW_FOV = '20deg';
const MODEL_CAMERA_ORBIT = 'auto auto auto';
const BADGES = [
  { key: 'veg', label: 'Veg', className: 'meta-veg' },
  { key: 'spicy', label: 'Spicy', className: 'meta-spicy' },
  { key: 'chefSpecial', label: "Chef's Special", className: 'meta-chef' }
];

function parseYes(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .match(/^(yes|true|1)$/);
}

function normalizeText(value) {
  return String(value ?? '').trim();
}

function mapRowToDish(row, index) {
  const name = normalizeText(row['Dish Name']);
  const category = normalizeText(row.Category) || 'Menu';
  const description = normalizeText(row.Description);
  const price1 = normalizeText(row.Price1 || row['Price 1']);
  const price2 = normalizeText(row.Price2 || row['Price 2']);
  const price3 = normalizeText(row.Price3 || row['Price 3']);
  const glbUrl = normalizeText(row['3d model'] || row['3D model']);

  return {
    id: `${name || 'dish'}-${category}-${index}`,
    name: name || `Dish ${index + 1}`,
    category,
    description,
    price1,
    price2,
    price3,
    image: normalizeText(row.Image),
    glbUrl,
    hasModel: glbUrl !== '' && glbUrl.toLowerCase() !== 'sampleurl',
    contains: normalizeText(row.Contains || row.Ingredients),
    pairsWellWith: normalizeText(row['Pairs Well With'] || row.Pairing),
    veg: !!parseYes(row.Veg),
    spicy: !!parseYes(row.Spicy),
    chefSpecial: !!parseYes(row['Chef Special'])
  };
}

function groupByCategory(rows) {
  const grouped = new Map();
  const categoryOrder = [];

  rows.forEach((row, index) => {
    const dish = mapRowToDish(row, index);
    if (!dish.category) {
      return;
    }
    if (!grouped.has(dish.category)) {
      grouped.set(dish.category, []);
      categoryOrder.push(dish.category);
    }
    grouped.get(dish.category).push(dish);
  });

  return { grouped, categoryOrder };
}

function isCloudinaryUrl(url) {
  return normalizeText(url).includes('res.cloudinary.com');
}

function cldTransform(url, params = {}) {
  if (!isCloudinaryUrl(url)) {
    return url;
  }

  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/');
    const uploadIndex = parts.findIndex((part) => part === 'upload');

    if (uploadIndex === -1) {
      return url;
    }

    const base = parts.slice(0, uploadIndex + 1).join('/');
    const rest = parts.slice(uploadIndex + 1).join('/');

    const tokens = ['f_auto', 'q_auto', 'dpr_auto', 'c_limit', params.w ? `w_${params.w}` : '']
      .filter(Boolean)
      .join(',');

    parsed.pathname = `${base}/${tokens}/${rest}`;
    return parsed.toString();
  } catch {
    return url;
  }
}

function buildSrcSet(url, widths = [160, 240, 320, 480, 640]) {
  if (!url) {
    return '';
  }
  return widths.map((width) => `${cldTransform(url, { w: width })} ${width}w`).join(', ');
}

function getHighResImageUrl(url) {
  return cldTransform(url, { w: 1920 });
}

function getPrice(dish) {
  return [dish.price1, dish.price2, dish.price3].filter(Boolean).join('  ');
}

function normalizeRows(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && Array.isArray(payload.rows)) {
    return payload.rows;
  }
  if (payload && Array.isArray(payload.data)) {
    return payload.data;
  }
  return [];
}

export default function App() {
  const [isLoading, setIsLoading] = useState(true);
  const [categories, setCategories] = useState([]);
  const [dishesByCategory, setDishesByCategory] = useState(new Map());
  const [dishModal, setDishModal] = useState({ open: false, dish: null, imageUrl: '' });

  const modelViewerRef = useRef(null);
  const savedScrollY = useRef(0);

  useEffect(() => {
    async function initMenu() {
      setIsLoading(true);
      let rows = [];

      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
        const cachedRows = normalizeRows(cached?.rows);
        const freshEnough = cached && cachedRows.length > 0 && Date.now() - cached.ts < CACHE_TTL_MS;
        if (freshEnough) {
          rows = cachedRows;
        }
      } catch {
        rows = [];
      }

      if (rows.length === 0 && SHEET_URL) {
        try {
          const response = await fetch(SHEET_URL);
          if (!response.ok) {
            throw new Error(`Failed response: ${response.status}`);
          }
          rows = normalizeRows(await response.json());
          if (rows.length === 0) {
            throw new Error('Sheet response was not an array of rows.');
          }
          localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), rows }));
        } catch (error) {
          console.error('Failed to load Google Sheets data:', error);
          rows = FALLBACK_DATA;
        }
      }

      if (rows.length === 0) {
        rows = FALLBACK_DATA;
      }

      const { grouped, categoryOrder } = groupByCategory(rows);
      setCategories(categoryOrder);
      setDishesByCategory(grouped);
      setIsLoading(false);
    }

    initMenu();
  }, []);

  useEffect(() => {
    if (!dishModal.open || !dishModal.dish?.hasModel || !modelViewerRef.current) {
      return undefined;
    }

    const viewer = modelViewerRef.current;
    const onLoad = () => {
      viewer.cameraOrbit = MODEL_CAMERA_ORBIT;
      viewer.cameraTarget = 'auto auto auto';
      viewer.fieldOfView = MODEL_VIEW_FOV;
      if (viewer.jumpCameraToGoal) {
        viewer.jumpCameraToGoal();
      }
    };

    viewer.addEventListener('load', onLoad);
    return () => viewer.removeEventListener('load', onLoad);
  }, [dishModal]);

  function lockScroll() {
    savedScrollY.current = window.scrollY;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${savedScrollY.current}px`;
    document.body.style.width = '100%';
  }

  function unlockScroll() {
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.width = '';
    window.scrollTo(0, savedScrollY.current);
  }

  async function openDishModal(dish) {
    if (!window.customElements || !window.customElements.get('model-viewer')) {
      if (dish.hasModel) {
        await import('https://cdn.jsdelivr.net/npm/@google/model-viewer@3/dist/model-viewer.min.js');
      }
    }

    lockScroll();
    setDishModal({ open: true, dish, imageUrl: getHighResImageUrl(dish.image) });
  }

  function closeDishModal() {
    setDishModal({ open: false, dish: null, imageUrl: '' });
    unlockScroll();
    if (modelViewerRef.current?.pause) {
      modelViewerRef.current.pause();
    }
  }

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key !== 'Escape') {
        return;
      }
      if (dishModal.open) {
        closeDishModal();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dishModal.open]);

  const hasMenuItems = useMemo(() => categories.length > 0, [categories]);

  return (
    <div className="menu-page">
      <section className="cover-section" aria-label="Restaurant cover page">
        <div className="cover-center">
          <p className="cover-eyebrow">Restaurant</p>
          <h1 className="cover-title">Neon Castle</h1>
          <p className="cover-script">- Shamanth and Keerthana</p>

          <div className="cover-credit">
            <p>Menu Created By</p>
            <p>Dinexp</p>
          </div>
        </div>

        <div className="cover-rule-wide" aria-hidden="true" />
        <div className="cover-rule-center" aria-hidden="true" />

        <div className="cover-footer-strip" aria-hidden="true">
          <p className="cover-footer-left">NC 2725</p>
          <div className="cover-footer-right-wrap">
            <p className="cover-footer-right">| Neon Castle |</p>
            <p className="cover-footer-script">Shamanth &amp; Keerthana</p>
          </div>
        </div>
      </section>

      <section className="menu-content" aria-label="Menu categories">
        <main className="menu-frame">
          {isLoading && (
            <section className="menu-loading" aria-live="polite">
              <p>Preparing menu...</p>
            </section>
          )}

          {!isLoading && !hasMenuItems && (
            <section className="menu-loading" aria-live="polite">
              <p>Menu is currently unavailable.</p>
            </section>
          )}

          {!isLoading &&
            categories.map((category, categoryIndex) => {
              const dishes = dishesByCategory.get(category) || [];
              return (
                <React.Fragment key={category}>
                  <section className="menu-category">
                    <h2 className="category-title">{category}</h2>
                    <div className="category-rule" />

                    {dishes.map((dish) => {
                      const dishBadges = BADGES.filter((badge) => dish[badge.key]);
                      return (
                        <article key={dish.id} className="dish-block-wrap">
                          <button
                            type="button"
                            className="dish-block"
                            onClick={() => openDishModal(dish)}
                            aria-label={`Open details for ${dish.name}`}
                          >
                            <h3 className="dish-name">{dish.name}</h3>
                            {dish.description && <p className="dish-subtext">{dish.description}</p>}
                            <p className="dish-price">{getPrice(dish) || 'Price on request'}</p>
                            {dishBadges.length > 0 && (
                              <p className="dish-meta" aria-label="Dietary labels">
                                {dishBadges.map((badge, index) => (
                                  <React.Fragment key={`${dish.id}-${badge.key}`}>
                                    {index > 0 && <span className="dish-dot"> · </span>}
                                    <span className={badge.className}>{badge.label}</span>
                                  </React.Fragment>
                                ))}
                              </p>
                            )}
                          </button>
                        </article>
                      );
                    })}
                  </section>

                  {categoryIndex < categories.length - 1 && <div className="section-divider">·  ·  ·</div>}
                </React.Fragment>
              );
            })}

          {!isLoading && hasMenuItems && (
            <footer className="menu-footer" aria-label="Menu footer">
              <div className="menu-footer-rule" />
              <p className="menu-footer-code">NC 2725</p>
              <p className="menu-logo-mark">NC</p>
            </footer>
          )}
        </main>
      </section>

      {dishModal.open && dishModal.dish && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`${dishModal.dish.name} details`} onClick={closeDishModal}>
          <div className="modal-flow-wrap">
            <div className="modal-panel" onClick={(event) => event.stopPropagation()}>
              <button type="button" className="modal-close" onClick={closeDishModal} aria-label="Close dish details">
                ×
              </button>

              <div className="modal-visual-wrap">
                <span className="visual-kind-pill">{dishModal.dish.hasModel ? '3D' : 'Photo'}</span>
                <div className="modal-visual-frame">
                  {dishModal.dish.hasModel ? (
                    <model-viewer
                      ref={modelViewerRef}
                      src={dishModal.dish.glbUrl}
                      alt={`${dishModal.dish.name} 3D model`}
                      ar=""
                      camera-controls=""
                      camera-orbit={MODEL_CAMERA_ORBIT}
                      camera-target="auto auto auto"
                      orbit-sensitivity="0.7"
                      class="modal-model-viewer"
                    />
                  ) : dishModal.imageUrl ? (
                    <img src={dishModal.imageUrl} alt={dishModal.dish.name} className="modal-image" />
                  ) : (
                    <div className="modal-image-fallback">Photo unavailable</div>
                  )}
                </div>
              </div>

              <div className="modal-copy">
                <h3 className="modal-dish-title">{dishModal.dish.name}</h3>
                <p className="modal-description">{dishModal.dish.description || 'No description available.'}</p>

                {dishModal.dish.pairsWellWith && (
                  <div className="modal-detail-block">
                    <p className="modal-detail-label">Pairs Well With</p>
                    <p className="modal-detail-value">{dishModal.dish.pairsWellWith}</p>
                  </div>
                )}

                {!dishModal.dish.pairsWellWith && dishModal.dish.contains && (
                  <div className="modal-detail-block">
                    <p className="modal-detail-label">Contains</p>
                    <p className="modal-detail-value">{dishModal.dish.contains}</p>
                  </div>
                )}

                <p className="modal-price">{getPrice(dishModal.dish) || 'Price on request'}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
