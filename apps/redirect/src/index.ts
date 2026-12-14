import { redirectUrl } from "./redirect.ts";

export default {
  fetch(request: Request): Response {
    return Response.redirect(redirectUrl(new URL(request.url)).toString(), 308);
  },
};
