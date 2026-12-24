// Metres in the rendered car. Give the fighters extra elbow room at the doors.
export const CAR = {
  stretch: 1.42, height: 1.11, bay: 5.875,
  wall: 1.98, roof: 2.50, edge: 0.965, seat: 0.45, partition: 1.19,
};
export const BAYS = [-CAR.bay, 0, CAR.bay];
export const DISPLAYS = [-CAR.bay - 1.94, -1.94];
export const END = CAR.bay * 1.5;

export function walkingWidth(z: number) {
  return Math.abs(z - Math.round(z / CAR.bay) * CAR.bay) < CAR.partition - 0.4 ? 1.34 : 0.56;
}
