import NextLink from "next/link";
import type { ComponentProps } from "react";

/**
 * The app's link: next/link WITHOUT prefetching. Every page here is rendered on the server for the signed-in user, so prefetching the links
 * of a long table (one or more per pilgrim) sent hundreds of requests per page view and kept the server busy for everybody.
 */
export default function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />;
}
