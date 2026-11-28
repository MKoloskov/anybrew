import { authRouter } from './routers/auth';
import { systemRouter } from './routers/system';
import { entityRouter } from './routers/entity';
import { requestRouter } from './routers/request';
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
});

export type AppRouter = typeof appRouter;
