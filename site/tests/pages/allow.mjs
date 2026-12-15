// Requests the checker's static server can't answer, named exactly, so an allowance never hides a real broken call.
// Make asks the server who's signed in when it comes round (only that): any probe that turns to Make allows it.
export const MAKE_ON_LOAD = [/\/api\/auth\/session$/];
