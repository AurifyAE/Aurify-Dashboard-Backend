import { Router } from 'express';
import {
  approveMerchant,
  getLiveScreen,
  getMyMerchant,
  getProfile,
  installTheme,
  listLayouts,
  listMerchantCommodities,
  listMerchantThemes,
  listNews,
  listThemes,
  publishLayout,
  registerMerchant,
  saveLayout,
  deleteLayout,
  updateProfile,
  upsertMerchantCommodity,
  deleteMerchantCommodity,
  upsertNews,
  deleteNews,
  listAllLiveScreens,
  checkScreenSlug,
  checkMerchantSlug,
  listLayoutVersions,
  restoreLayoutVersion,
} from '../controllers/marketplace.controller';
import { protect, requireRole } from '../middlewares/auth.middleware';

const router = Router();

router.get('/live/:merchantSlug', getLiveScreen);
router.get('/live/:merchantSlug/:screenSlug', getLiveScreen);

router.use(protect);

router.get('/screens/all', listAllLiveScreens);
router.get('/screens/check-slug', checkScreenSlug);
router.get('/merchant/check-slug', checkMerchantSlug);

router.get('/merchant/me', getMyMerchant);
router.post('/merchant/register', registerMerchant);
router.patch('/merchant/:merchantId/status', requireRole('super_admin', 'admin'), approveMerchant);

router.get('/profile', getProfile);
router.put('/profile', updateProfile);

router.get('/themes', listThemes);
router.get('/themes/installed', listMerchantThemes);
router.post('/themes/:themeId/install', installTheme);

router.get('/layouts', listLayouts);
router.put('/layouts', saveLayout);
router.delete('/layouts/:layoutId', deleteLayout);
router.post('/layouts/:layoutId/publish', publishLayout);
router.get('/layouts/:layoutId/versions', listLayoutVersions);
router.post('/layouts/:layoutId/versions/:version/restore', restoreLayoutVersion);

router.get('/merchant-commodities', listMerchantCommodities);
router.post('/merchant-commodities', upsertMerchantCommodity);
router.patch('/merchant-commodities/:id', upsertMerchantCommodity);
router.delete('/merchant-commodities/:id', deleteMerchantCommodity);

router.get('/news', listNews);
router.post('/news', upsertNews);
router.patch('/news/:id', upsertNews);
router.delete('/news/:id', deleteNews);

export default router;
