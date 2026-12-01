"use client";

import FireglowApp from "./FireglowApp";

export default function FireglowClient(props: { initialSearch: string; initialDate: string }) {
  return <FireglowApp key={JSON.stringify([props.initialSearch, props.initialDate])} {...props} />;
}
