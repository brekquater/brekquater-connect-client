import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { catchError, from, switchMap, throwError } from 'rxjs';
import type { Connect } from './index.js';

/** `provideHttpClient(withInterceptors([connectInterceptor(() => connect)]))` */
export function connectInterceptor(connect: () => Connect): HttpInterceptorFn {
  return (request, next) => {
    const session = connect();
    if (!session.isOurs(request.url)) return next(request);
    const send = (token: string | null) =>
      next(
        request.clone({
          ...(token && { setHeaders: { Authorization: `Bearer ${token}` } }),
          withCredentials: session.credentials === 'include' || request.withCredentials,
        })
      );
    return from(session.accessToken()).pipe(
      switchMap((token) =>
        send(token).pipe(
          catchError((error: unknown) =>
            token && error instanceof HttpErrorResponse && error.status === 401
              ? from(session.renewAfter(token)).pipe(switchMap(send))
              : throwError(() => error)
          )
        )
      )
    );
  };
}
