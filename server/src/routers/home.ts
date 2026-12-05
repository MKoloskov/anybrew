import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { cleanSkillChoice, HOME_SKILLS, HOME_SKILLS_MAX, skillFields } from '../home';
import { findField } from '../schemas/types';
import { authedProcedure, router } from '../trpc';
import { loadVisible, toDto, writeField } from './entity';

// The Home page of a character (task U6). Home shows values of other pages; its buttons are those of
// Combat, the spell pages and the limited uses. The one thing it stores is the choice of skills.
export const homeRouter = router({
  /**
   * The "most used skills" of a character: up to six of the skills of its sheet, chosen by its owner
   * or the DM, in Read mode as well. A logged change of the field `home_skills`, like any field change.
   */
  setSkills: authedProcedure.input(z.object({ id: z.string(), skills: z.array(z.string().max(80)).max(40) })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    const dto = toDto(ctx.db, row, viewer);
    // The field is written by this procedure only, so it is not among the editable fields: who may
    // change the sheet and receives the field may set it.
    if (row.typeKey !== 'character' || !dto.canEdit || !findField(dto.schema, HOME_SKILLS)) throw new TRPCError({ code: 'FORBIDDEN' });
    // Only skills the caller receives: a skill the DM closed to them cannot be named.
    const next = cleanSkillChoice(skillFields(dto.schema).map((f) => f.id), input.skills);
    if (!next) throw new TRPCError({ code: 'BAD_REQUEST', message: `Choose up to ${HOME_SKILLS_MAX} skills of this sheet` });
    ctx.db.transaction((tx) => {
      writeField(tx, row.id, HOME_SKILLS, next.length ? next : null, ctx.user.id);
    });
    return { skills: next };
  }),
});
