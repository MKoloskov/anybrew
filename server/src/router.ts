import { authRouter } from './routers/auth';
import { choiceRouter } from './routers/choices';
import { classAbilityRouter } from './routers/class-abilities';
import { combatRouter } from './routers/combat';
import { systemRouter } from './routers/system';
import { entityRouter } from './routers/entity';
import { handbookRouter } from './routers/handbooks';
import { homeRouter } from './routers/home';
import { limitedUsesRouter } from './routers/limited-uses';
import { dmTableRouter } from './routers/dm-table';
import { mentionRouter } from './routers/mention';
import { ownerRouter } from './routers/owner';
import { progressionRouter } from './routers/progression';
import { requestRouter } from './routers/request';
import { searchRouter } from './routers/search';
import { spellsRouter } from './routers/spells';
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
  progression: progressionRouter,
  spells: spellsRouter,
  spellView: spellViewRouter,
  classAbility: classAbilityRouter,
  limitedUses: limitedUsesRouter,
  choice: choiceRouter,
  dmTable: dmTableRouter,
  owner: ownerRouter,
  combat: combatRouter,
  home: homeRouter,
  handbook: handbookRouter,
});

export type AppRouter = typeof appRouter;
