import { authRouter } from './routers/auth';
import { systemRouter } from './routers/system';
import { entityRouter } from './routers/entity';
import { mentionRouter } from './routers/mention';
import { requestRouter } from './routers/request';
import { searchRouter } from './routers/search';
import { spellViewRouter } from './routers/spell-view';
import { storyRouter } from './routers/story';
import { translationRouter } from './routers/translation';
import { router } from './trpc';

export const appRouter = router({
  auth: authRouter,
  system: systemRouter,
  entity: entityRouter,
  request: requestRouter,
  story: storyRouter,
  translation: translationRouter,
  search: searchRouter,
  mention: mentionRouter,
  spellView: spellViewRouter,
});

export type AppRouter = typeof appRouter;
