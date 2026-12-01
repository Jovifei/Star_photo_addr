"use client";

import CloudSeaApp from "./CloudSeaApp";

export default function CloudSeaClient(props: { initialSearch: string; initialDate: string }) {
  return <CloudSeaApp key={JSON.stringify([props.initialSearch, props.initialDate])} {...props} />;
}
