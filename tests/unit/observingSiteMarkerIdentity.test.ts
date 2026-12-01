// @vitest-environment jsdom
import {createElement,useLayoutEffect,useRef} from "react";
import {cleanup,render} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {latLng, type DivIcon, type LatLngExpression} from "leaflet";
const received = vi.hoisted(() => ({positions: [] as LatLngExpression[]}));
vi.mock("react-leaflet",()=>({
 useMap:()=>({}),Tooltip:()=>null,
 Marker:({icon,position}:{icon:DivIcon;position:LatLngExpression})=>{received.positions.push(position);const host=useRef<HTMLDivElement>(null);useLayoutEffect(()=>{const previous=host.current!.firstElementChild as HTMLElement|null;host.current!.replaceChildren(icon.createIcon(previous??undefined));},[icon]);return createElement("div",{ref:host});},
}));
import {ObservingSiteMarker} from "@/components/ObservingSitesLayer";
afterEach(()=>{cleanup();received.positions=[];});
it("updates live color, selection and reference without replacing the marker's touch target",()=>{
 const view=render(createElement(ObservingSiteMarker,{position:[30,120],color:"#123456",selected:false,bortle:2}));
 const target=view.container.querySelector<HTMLElement>(".observing-site-dot")!;
 view.rerender(createElement(ObservingSiteMarker,{position:[30,120],color:"#654321",selected:true,bortle:3}));
 expect(view.container.querySelector(".observing-site-dot")).toBe(target);
 expect(target.style.getPropertyValue("--site-color")).toBe("#654321");
 expect(target.style.getPropertyValue("--site-scale")).toBe("1.28");
 expect(target.dataset.bortle).toBe("3");
 expect(received.positions[1]).toBe(received.positions[0]);
});
it("still moves the marker when its actual coordinates change",()=>{
 const view=render(createElement(ObservingSiteMarker,{position:[30,120],color:"#123456",selected:false,bortle:2}));
 view.rerender(createElement(ObservingSiteMarker,{position:[31,121],color:"#123456",selected:false,bortle:2}));
 expect(received.positions[1]).not.toBe(received.positions[0]);
 expect(latLng(received.positions[1])).toMatchObject({lat:31,lng:121});
});
