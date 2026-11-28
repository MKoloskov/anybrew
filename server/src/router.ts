import { authRouter } from './routers/auth';
import { systemRouter } from './routers/system';
import { entityRouter } from './routers/entity';
import { mentionRouter } from './routers/mention';
import { requestRouter } from './routers/request';
import { translationRouter } from './routers/translation';
import { router } from './trpc';

export const appRouter = router({
  auth: authRouter,
  system: systemRouter,
  entity: entityRouter,
  request: requestRouter,
  translation: translationRouter,
  mention: mentionRouter,
});

export type AppRouter = typeof appRouter;
