import {authRequired, authRoute, failure, getSession, json, setSession, supabaseConfig} from '../server/supabase.js';
import {notesRoute} from '../server/notes.js';
import {publicationRoute, publicNoteRoute} from '../server/sharing.js';
import {startGoogleLogin} from '../server/google-auth.js';
import {createSubject} from '../server/subjects.js';

export async function handle(request, env = process.env) {
    try {
      const url = new URL(request.url);
      if (request.method !== 'GET' && request.headers.has('origin') && request.headers.get('origin') !== url.origin) {
        return failure(403, 'Astra에서 다시 시도해 주세요.');
      }
      const route = url.searchParams.get('route') || '';
      const subjects = route === 'subjects';
      const sessionCheck = route === 'session' && request.method === 'GET';
      const auth = /^auth\/(code|verify|google|logout)$/.exec(route);
      const note = /^notes(?:\/([a-z0-9-]{1,55})(?:\/(file|upload|transcribe|publication))?)?$/i.exec(route);
      const publicNote = /^public\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/(original))?$/i.exec(route);
      if (!auth && !note && !publicNote && !subjects && !sessionCheck) return failure(404, '요청을 찾을 수 없어요.');
      const config = supabaseConfig(env);
      if (publicNote) return await publicNoteRoute(request, config, publicNote[1], Boolean(publicNote[2]));
      if (auth?.[1] === 'google') return await startGoogleLogin(request, config, url);
      if (auth) return await authRoute(request, config, auth[1]);
      const session = await getSession(request, config);
      if (!session?.user?.id || !session.user.email) return authRequired();
      const expected = request.headers.get('x-astra-account');
      if (expected !== null && expected !== session.user.id) {
        const conflict = failure(409, '로그인 계정이 바뀌었어요. 이전 계정으로 다시 로그인해 주세요.');
        return session.rotated ? setSession(conflict, session.rotated) : conflict;
      }
      let response;
      if (sessionCheck) response = json({ok: true});
      else if (subjects) response = await createSubject(request, config, session);
      else if (note[2] === 'publication') response = await publicationRoute(request, config, session, note[1]);
      else response = await notesRoute(request, env, config, session, note[1], note[2]);
      return session.rotated ? setSession(response, session.rotated) : response;
    } catch (error) {
      if (error instanceof SyntaxError) return failure(400, '입력 형식을 확인해 주세요.');
      console.error('Astra API:', error?.message);
      return failure(503, '저장소 또는 로그인 서비스에 연결할 수 없어요.');
    }
}

export default {fetch: request => handle(request)};
