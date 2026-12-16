/** Browser-safe path to view a stored file (the server checks access, then redirects to a signed URL). */
export const mediaViewPath = (key: string) => `/api/media/${key.split('/').map(encodeURIComponent).join('/')}`;
