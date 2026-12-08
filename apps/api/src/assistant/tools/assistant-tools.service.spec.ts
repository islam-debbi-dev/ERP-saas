import { type CurrentUserInfo } from '../../auth/auth.types';
import { AssistantToolsService } from './assistant-tools.service';

describe('AssistantToolsService.run', () => {
  // The name is rejected before any service is used, so none is needed.
  const none = undefined as never;
  const service = new AssistantToolsService(
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
  );
  const user = {} as CurrentUserInfo;

  it.each(['constructor', 'toString', '__proto__'])(
    'answers INVALID_INPUT for the prototype name %s',
    async (name) => {
      await expect(service.run(name, {}, user)).resolves.toMatchObject({
        status: 'INVALID_INPUT',
      });
    },
  );
});
