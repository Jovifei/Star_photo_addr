"use client";

import FireglowApp from "./FireglowApp";

export default function FireglowClient(props: Parameters<typeof FireglowApp>[0]) {
  return <FireglowApp key={JSON.stringify([props.initialSearch, props.initialDate])} {...props} />;
}
