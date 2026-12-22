import {failure, json, supabase} from './supabase.js';

const SUBJECTS = '/rest/v1/astra_subjects';

export async function listSubjects(requestSupabase, ownerFilter) {
  const query = new URLSearchParams({...ownerFilter, select: 'name', order: 'name.asc'});
  const response = await requestSupabase(SUBJECTS + '?' + query);
  // Older deployments can continue loading notes before migration 0004 is installed.
  if (response.status === 404) return [];
  if (!response.ok) throw new Error('Could not load subjects.');
  return (await response.json()).map(row => row.name);
}

export async function createSubject(request, config, session) {
  if (request.method !== 'POST') return failure(405, '지원하지 않는 요청이에요.');
  const input = await request.json();
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 50) return failure(400, '과목 이름을 1~50자로 입력해 주세요.');
  const response = await supabase(config, SUBJECTS + '?on_conflict=owner_id,name', {
    token: session.token, method: 'POST',
    headers: {prefer: 'resolution=ignore-duplicates,return=minimal'},
    value: {owner_id: session.user.id, name},
  });
  if (response.status === 404) {
    return failure(503, '과목 추가를 쓰려면 Supabase SQL Editor에서 0004_astra_subjects.sql을 실행해 주세요.');
  }
  if (!response.ok) throw new Error('Could not save the subject.');
  return json({name});
}
