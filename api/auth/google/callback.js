import {finishGoogleLogin} from '../../../server/google-auth.js';

export default {fetch: request => finishGoogleLogin(request)};
