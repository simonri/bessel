import { type DefaultBodyType, HttpResponse, http } from "msw";

/** The API's answer to a GET, typed by the generated client so made-up data follows the schema:
 *  `answer<ListProjectsResponses[200]>("/v1/projects", [])`. */
export const answer = <T>(path: string, body: NoInfer<T>) =>
  http.get(`*${path}`, () => HttpResponse.json(body as DefaultBodyType));
