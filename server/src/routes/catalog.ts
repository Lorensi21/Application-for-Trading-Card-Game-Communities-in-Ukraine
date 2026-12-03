import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { cardParamSchema, catalogQuerySchema, rarityQuerySchema, setParamSchema } from '../schemas';

export const catalogRouter = Router();

catalogRouter.get('/sets', validate(), http.listSets);
catalogRouter.get('/rarities', validate({ query: rarityQuerySchema }), http.listRarities);
catalogRouter.get('/cards', validate({ query: catalogQuerySchema }), http.browseCards);
// Browsing and searching the catalog is open to guests; a card's details and price trend are for signed-in members.
catalogRouter.get('/cards/:cardId', requireAuth, validate({ params: cardParamSchema }), http.getCard);
catalogRouter.get('/sets/:setCode', requireAuth, validate({ params: setParamSchema }), http.getSet);
